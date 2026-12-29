/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import { useEffect, useState } from 'react';
import { readPasswordLengthRule, refusalSentence, servedPasswordLengthProblem, useAuth, usePasswordLengthRule } from '@object-ui/auth';
import { Button, Checkbox, Input, Label } from '@object-ui/components';
import { useObjectTranslation } from '@object-ui/i18n';
import { useImpersonationExit, type ImpersonationExit } from '../layout/useImpersonationExit.js';
import { passwordPolicyRefusalMessages, passwordLengthRefusalMessages } from './auth/signInRefusalMessages.js';

/**
 * ADR-0069 — full-screen remediation overlay.
 *
 * When the backend blocks a logged-in user with `403 PASSWORD_EXPIRED` /
 * `PASSWORD_RESET_REQUIRED` / `MFA_REQUIRED`, the API fetch interceptor raises
 * `remediationRequired` on the auth context. This overlay guides the user
 * through the fix (change the password — expired, or reset by an
 * administrator — or enrol an authenticator) instead of leaving them staring
 * at failing requests. On success it reloads so the app re-fetches cleanly.
 *
 * ## On an impersonation session (objectui#13208)
 *
 * The overlay covers the whole console, the impersonation banner included, so
 * an administrator impersonating a held user would otherwise be left with the
 * held user's own credential forms and "Sign out instead". The posture is the
 * impersonated user's to clear, not the administrator's: when the session
 * carries `impersonatedBy` the overlay offers neither form. It says the user
 * has to do it themselves and offers "Stop impersonating", the banner's own
 * exit (`useImpersonationExit`, shared, not copied). The overlay still appears
 * for whatever posture the server reports; what it offers is what changes.
 * Once the stop has restored the administrator, it clears the gate and
 * reloads, the way its other two successes do. A stop that fails, or that
 * restores nobody, keeps the overlay up and says so.
 */
export function RemediationOverlay() {
  const { remediationRequired, setRemediationRequired } = useAuth();
  const exit = useImpersonationExit();
  const { restored } = exit;

  // Back as the administrator: the gate was raised against the impersonated
  // user's session, so it is not the administrator's to clear.
  useEffect(() => {
    if (!restored) return;
    setRemediationRequired(null);
    window.location.reload();
  }, [restored, setRemediationRequired]);

  if (!remediationRequired) return null;
  const passwordPosture =
    remediationRequired.code === 'PASSWORD_EXPIRED' ||
    remediationRequired.code === 'PASSWORD_RESET_REQUIRED';
  // Held on `stopping` and `restored` too: the re-resolved session drops
  // `impersonatedBy` before the reload, and in that moment the administrator
  // must not be shown the impersonated user's forms as if they were their own.
  const impersonating = Boolean(exit.impersonatedBy) || exit.stopping || restored;
  return (
    // The overlay scrolls: on a phone the authenticator step (QR code, backup
    // codes, code field) is taller than what the keyboard leaves of the screen,
    // and a fixed, centred card would cut off its top and its submit button.
    // Below `sm` every control is a 44 px touch target.
    <div className="fixed inset-0 z-[200] overflow-y-auto bg-background/95 backdrop-blur-sm">
      <div className="flex min-h-full items-center justify-center p-4">
        <div
          data-testid="remediation-card"
          className="w-full max-w-md rounded-xl border bg-card p-6 shadow-xl max-sm:[&_button]:min-h-[44px] max-sm:[&_input]:min-h-[44px] max-sm:[&_summary]:leading-[44px]"
        >
          {impersonating ? (
            <ImpersonationExitPanel exit={exit} passwordPosture={passwordPosture} />
          ) : passwordPosture ? (
            <ChangePasswordForm
              forcedReset={remediationRequired.code === 'PASSWORD_RESET_REQUIRED'}
              message={remediationRequired.message}
            />
          ) : (
            <MfaEnrollForm message={remediationRequired.message} />
          )}
        </div>
      </div>
    </div>
  );
}

/**
 * The impersonation-session face of the overlay: who is held and why, that
 * only they can clear it, and the way back to the administrator's own session.
 * The server's `message` is not shown: it is written to the held user.
 */
function ImpersonationExitPanel({
  exit,
  passwordPosture,
}: {
  exit: ImpersonationExit;
  passwordPosture: boolean;
}) {
  const { t } = useObjectTranslation();
  const user = exit.impersonatedName;
  const busy = exit.stopping || exit.restored;
  return (
    <div className="space-y-4" data-testid="remediation-impersonation-exit">
      <div>
        <h2 className="text-lg font-semibold">
          {passwordPosture
            ? t('auth.remediation.impersonation.passwordTitle', { user })
            : t('auth.remediation.impersonation.mfaTitle', { user })}
        </h2>
        <p className="mt-1 text-sm text-muted-foreground">
          {t('auth.remediation.impersonation.body', { user })}
        </p>
      </div>
      {exit.stopError ? (
        <p role="alert" data-testid="remediation-impersonation-stop-error" className="text-sm text-destructive">
          {t('impersonation.banner.stopFailed', { reason: exit.stopError })}
        </p>
      ) : null}
      {exit.notRestored ? (
        <p role="alert" data-testid="remediation-impersonation-not-restored" className="text-sm text-destructive">
          {t('impersonation.banner.notRestored', { user })}
        </p>
      ) : null}
      <Button
        type="button"
        className="w-full"
        onClick={() => { void exit.stop(); }}
        disabled={busy}
        data-testid="remediation-impersonation-stop"
      >
        {busy ? t('impersonation.banner.stopping') : t('impersonation.banner.stop')}
      </Button>
      <SignOutLink />
    </div>
  );
}

function SignOutLink() {
  const { signOut } = useAuth();
  const { t } = useObjectTranslation();
  return (
    <button
      type="button"
      onClick={() => { void signOut(); }}
      className="mt-4 w-full text-center text-xs text-muted-foreground hover:text-foreground hover:underline"
    >
      {t('auth.remediation.signOut')}
    </button>
  );
}

function ChangePasswordForm({ forcedReset, message }: { forcedReset: boolean; message: string }) {
  const { changePassword, setRemediationRequired } = useAuth();
  const { t } = useObjectTranslation();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [signOutOthers, setSignOutOthers] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // The served length rule: stated under the field and checked before submit.
  // A server length refusal means the rule moved since it was read, so that
  // sentence names no number.
  const { rule: servedRule } = usePasswordLengthRule();
  // A server length refusal means the rule read is stale: from then on the
  // form states and checks no number, as when none is served.
  const [ruleStale, setRuleStale] = useState(false);
  const rule = ruleStale ? readPasswordLengthRule(null) : servedRule;
  const lengthProblem = servedPasswordLengthProblem(next, rule);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (next !== confirm) { setError(t('auth.remediation.password.mismatch')); return; }
    if (lengthProblem) {
      setError(passwordLengthRefusalMessages(t, rule)[lengthProblem === 'too_short' ? 'PASSWORD_TOO_SHORT' : 'PASSWORD_TOO_LONG']);
      return;
    }
    // A forced reset exists to move the user off the password an administrator
    // issued, and the server refuses that password as the new one
    // (`PASSWORD_REUSE`) whatever the history depth. Say so here, in the
    // user's language, rather than sending a change that cannot complete.
    if (forcedReset && next === current) { setError(t('auth.remediation.password.sameAsTemporary')); return; }
    setBusy(true);
    try {
      await changePassword(current, next, { revokeOtherSessions: signOutOthers });
      setRemediationRequired(null);
      window.location.reload();
    } catch (err) {
      // A wrong current (or temporary) password is refused with the code
      // `INVALID_PASSWORD` and the English sentence "Invalid password", so the
      // code is what is translated; any other refusal still shows the server's
      // own message.
      const code = (err as { code?: unknown } | null)?.code;
      const lengthRefusal = typeof code === 'string' ? passwordLengthRefusalMessages(t)[code] : undefined;
      if (lengthRefusal) setRuleStale(true);
      setError(
        code === 'INVALID_PASSWORD'
          ? t('auth.remediation.password.wrongPassword')
          : lengthRefusal
            ?? refusalSentence(err, passwordPolicyRefusalMessages(t))
            ?? (err instanceof Error ? err.message : t('auth.remediation.password.failed')),
      );
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="space-y-4">
      <div>
        {/* An administrator-forced reset is not an expiry: "your password has
            expired" would be false for it, so it gets its own title. */}
        <h2 className="text-lg font-semibold">
          {forcedReset ? t('auth.remediation.password.resetTitle') : t('auth.remediation.password.title')}
        </h2>
        {/* An expiry's `message` is server-authored (localized upstream or not
            at all); only the empty-message fallback is ours to translate. A
            forced reset's body is ours, as its title is: the code alone says
            what happened, and the server's sentence only repeats the title in
            the server's language. */}
        <p className="mt-1 text-sm text-muted-foreground">
          {forcedReset
            ? t('auth.remediation.password.resetBody')
            : message || t('auth.remediation.password.fallbackMessage')}
        </p>
      </div>
      <div className="space-y-2">
        {/* After a forced reset the password in hand is the one an
            administrator issued, so the field is named for it. */}
        <Label htmlFor="rem-cur">
          {forcedReset ? t('auth.remediation.password.temporary') : t('auth.remediation.password.current')}
        </Label>
        <Input id="rem-cur" type="password" autoComplete="current-password" value={current}
          onChange={(e) => setCurrent(e.target.value)} required />
      </div>
      <div className="space-y-2">
        <Label htmlFor="rem-new">{t('auth.remediation.password.next')}</Label>
        <Input id="rem-new" type="password" autoComplete="new-password" value={next}
          onChange={(e) => setNext(e.target.value)} required aria-describedby={rule.served ? 'rem-new-rule' : undefined} />
        {rule.served ? (
          <p id="rem-new-rule" className="text-xs text-muted-foreground">
            {t('auth.passwordRule.atLeast', { defaultValue: 'Use at least {{min}} characters.', min: rule.min })}
          </p>
        ) : null}
      </div>
      <div className="space-y-2">
        <Label htmlFor="rem-conf">{t('auth.remediation.password.confirm')}</Label>
        <Input id="rem-conf" type="password" autoComplete="new-password" value={confirm}
          onChange={(e) => setConfirm(e.target.value)} required />
      </div>
      {/* The row is the phone's touch target; the box keeps its own size
          against the card's 44 px rule for buttons. */}
      <div className="flex items-center gap-2 max-sm:min-h-[44px]">
        <Checkbox id="rem-others" checked={signOutOthers} disabled={busy} className="max-sm:!min-h-4"
          onCheckedChange={(checked) => setSignOutOthers(checked === true)} />
        <Label htmlFor="rem-others" className="font-normal">
          {t('auth.passwordChange.signOutOthers', { defaultValue: 'Sign out other devices' })}
        </Label>
      </div>
      {error ? <p className="text-sm text-destructive">{error}</p> : null}
      <Button type="submit" className="w-full" disabled={busy}>
        {busy ? t('auth.remediation.password.submitting') : t('auth.remediation.password.submit')}
      </Button>
      <SignOutLink />
    </form>
  );
}

function TotpQr({ uri }: { uri: string }) {
  const [error, setError] = useState<string | null>(null);
  const ref = (node: HTMLCanvasElement | null) => {
    if (!node || !uri) return;
    // `qrcode` loads when a QR first draws, not with every console page
    // (objectstack#37572). A failed chunk load shows its message in place of
    // the canvas, as an encoding error does.
    void import('qrcode')
      .then(({ toCanvas }) => toCanvas(node, uri, { width: 184, margin: 1 }, (err) => { if (err) setError(err.message); }))
      .catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)));
  };
  return (
    <div className="flex justify-center rounded-md border bg-white p-3">
      {error ? <span className="text-sm text-destructive">{error}</span> : <canvas ref={ref} />}
    </div>
  );
}

/**
 * What the authenticator step says when the server refuses it, in the user's
 * language where the refusal is one the console can name:
 *
 * - `404`: the `/two-factor/*` endpoints are not mounted, i.e. two-factor is off
 *   on this deployment, so no password or code the user types can succeed. The
 *   sentence says that and who can change it, instead of `… failed (404)`.
 * - `INVALID_PASSWORD`: the password confirmation was wrong (the same sentence
 *   the password screen uses).
 *
 * Any other refusal keeps the server's own message; an error with none falls
 * back to FALLBACK_KEY.
 */
function enrollRefusalMessage(
  err: unknown,
  t: ReturnType<typeof useObjectTranslation>['t'],
  fallbackKey: string,
): string {
  const { status, code } = (err ?? {}) as { status?: unknown; code?: unknown };
  if (status === 404) return t('auth.remediation.mfa.unavailable');
  if (code === 'INVALID_PASSWORD') return t('auth.remediation.password.wrongPassword');
  return err instanceof Error && err.message ? err.message : t(fallbackKey);
}

function MfaEnrollForm({ message }: { message: string }) {
  const { enrollTotp, verifyTotp, setRemediationRequired } = useAuth();
  const { t } = useObjectTranslation();
  const [step, setStep] = useState<'password' | 'verify'>('password');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [totpUri, setTotpUri] = useState('');
  const [backupCodes, setBackupCodes] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const start = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null); setBusy(true);
    try {
      const { totpURI, backupCodes: codes } = await enrollTotp(password);
      setTotpUri(totpURI);
      setBackupCodes(codes ?? []);
      setStep('verify');
    } catch (err) {
      setError(enrollRefusalMessage(err, t, 'auth.remediation.mfa.enrollFailed'));
    } finally {
      setBusy(false);
    }
  };

  const verify = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null); setBusy(true);
    try {
      await verifyTotp(code.trim());
      setRemediationRequired(null);
      window.location.reload();
    } catch (err) {
      setError(enrollRefusalMessage(err, t, 'auth.remediation.mfa.invalidCode'));
      setBusy(false);
    }
  };

  if (step === 'password') {
    return (
      <form onSubmit={start} className="space-y-4">
        <div>
          <h2 className="text-lg font-semibold">{t('auth.remediation.mfa.title')}</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            {message || t('auth.remediation.mfa.fallbackMessage')}
          </p>
        </div>
        <div className="space-y-2">
          <Label htmlFor="rem-pw">{t('auth.remediation.mfa.confirmPassword')}</Label>
          <Input id="rem-pw" type="password" autoComplete="current-password" value={password}
            onChange={(e) => setPassword(e.target.value)} required />
        </div>
        {error ? <p className="text-sm text-destructive">{error}</p> : null}
        <Button type="submit" className="w-full" disabled={busy}>
          {busy ? t('auth.remediation.mfa.preparing') : t('auth.remediation.mfa.continue')}
        </Button>
        <SignOutLink />
      </form>
    );
  }

  return (
    <form onSubmit={verify} className="space-y-4">
      <div>
        <h2 className="text-lg font-semibold">{t('auth.remediation.mfa.scanTitle')}</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          {t('auth.remediation.mfa.scanBody')}
        </p>
      </div>
      {totpUri ? <TotpQr uri={totpUri} /> : null}
      {backupCodes.length > 0 ? (
        <details className="rounded-md border bg-muted/40 p-3 text-xs">
          <summary className="cursor-pointer font-medium">{t('auth.remediation.mfa.backupTitle')}</summary>
          <p className="mt-1 text-muted-foreground">{t('auth.remediation.mfa.backupBody')}</p>
          <div className="mt-2 grid grid-cols-2 gap-1 font-mono">
            {backupCodes.map((c) => <span key={c}>{c}</span>)}
          </div>
        </details>
      ) : null}
      <div className="space-y-2">
        <Label htmlFor="rem-code">{t('auth.remediation.mfa.codeLabel')}</Label>
        <Input id="rem-code" inputMode="numeric" autoComplete="one-time-code" maxLength={8}
          placeholder="123456" value={code} onChange={(e) => setCode(e.target.value)} required />
      </div>
      {error ? <p className="text-sm text-destructive">{error}</p> : null}
      <Button type="submit" className="w-full" disabled={busy}>
        {busy ? t('auth.remediation.mfa.verifying') : t('auth.remediation.mfa.verify')}
      </Button>
      <SignOutLink />
    </form>
  );
}
