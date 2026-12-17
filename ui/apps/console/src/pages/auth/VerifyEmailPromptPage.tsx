/**
 * VerifyEmailPromptPage — the verification-mail page shown after sign-up,
 * after a sign-in attempt was blocked by `EMAIL_NOT_VERIFIED`, and after an
 * invitation accept was refused for an unverified address.
 *
 * Only the sign-up arrival has had a mail sent for it, and only it says so
 * (`?sent=1`, `./verifyEmailPromptQuery`). Every other arrival asks the person
 * to send the link and reads "sent" only once the button has sent it
 * (objectstack#34706).
 *
 * The mail carries a link and a 6-digit code. Once a mail went out, the page
 * takes the code: typed or pasted, it is sent on its sixth digit to
 * `GET /verify-email?email=&code=`, which redeems it at the link's own door
 * (plugin-auth `email-verification-code.ts`), so a correct code verifies the
 * address, signs the person in where the link would, and the page lands where
 * the link lands (`verificationCallbackURL`). A wrong, expired or exhausted
 * code is said in the UI language, by its error code.
 *
 * Each send issues a new code and ends the previous one, so the resend button
 * waits {@link RESEND_COOLDOWN_SECONDS} after every send, the sign-up's own
 * included, with the seconds left on it.
 *
 * On a deployment that sends no mail (`features.emailDelivery: false` on
 * `/auth/config`, read as `ForgotPasswordForm` reads it) no link and no code
 * can arrive, so the page says so, offers no send and no code field, and
 * names the way in: an administrator creates or admits the account. Only an
 * explicit `false` does this; an absent key or a failed config read keeps the
 * page as it is. When the arrival came through an invitation link (`redirect`
 * names `/accept-invitation/<id>`), the account already exists and the one
 * step left is the administrator's: open that invitation and choose Add to
 * Organization Directly (`sys_invitation.admit_invitation`), after which the
 * person signs in again. The page names that step instead of the generic one,
 * so the invitee can tell the person who invited them what to do.
 *
 * Ported from `framework/apps/account/src/routes/verify-email-prompt.tsx`.
 * Calls `useAuth().sendVerificationEmail(email, callbackURL)` on resend.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { MailCheck, MailX, RefreshCw } from 'lucide-react';
import { toast } from 'sonner';
import { createAuthenticatedFetch, useAuth } from '@object-ui/auth';
import { useObjectTranslation } from '@object-ui/i18n';
import {
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Input,
  Label,
} from '@object-ui/components';
import { AuthLayout } from './AuthLayout';
import { handoffMarkQuery, verificationCallbackURL } from './handoffRedirect';
import { VERIFICATION_SENT_PARAM } from './verifyEmailPromptQuery';
import { invitationIdOf } from '@object-ui/app-shell';
import { withConsoleBaseRootRelative } from '../../utils/consoleBase';

const AUTH_BASE = `${import.meta.env.VITE_SERVER_URL || ''}/api/v1/auth`;

/** Digits in the code the mail carries. */
export const VERIFICATION_CODE_LENGTH = 6;

/** Seconds the resend button waits after a send. */
export const RESEND_COOLDOWN_SECONDS = 60;

/** The i18n key each refusal of a code is said with; anything else is `codeFailed`. */
const CODE_REFUSAL_KEYS: Record<string, { key: string; defaultValue: string }> = {
  VERIFICATION_CODE_INVALID: {
    key: 'auth.verifyEmail.codeInvalid',
    defaultValue: 'That code is not correct. Check the email and try again.',
  },
  VERIFICATION_CODE_EXPIRED: {
    key: 'auth.verifyEmail.codeExpired',
    defaultValue: 'That code has expired. Send a new email to get a new code.',
  },
  VERIFICATION_CODE_ATTEMPTS_EXHAUSTED: {
    key: 'auth.verifyEmail.codeAttemptsExhausted',
    defaultValue: 'Too many wrong codes. Use the link in the email, or send a new email later.',
  },
};

export function VerifyEmailPromptPage() {
  const { t } = useObjectTranslation();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const email = params.get('email') ?? '';
  const redirect = params.get('redirect') ?? '';
  // Came through an invitation link: the no-mail page names the admin's step.
  const invitationArrival = invitationIdOf(redirect) !== null;
  // Did this arrival's server call already send the mail? Only the sign-up's.
  const sentOnArrival = params.get(VERIFICATION_SENT_PARAM) === '1';
  const { sendVerificationEmail, getAuthConfig } = useAuth();

  // Whether mail leaves this deployment; unknown (absent key, failed read) is not "off".
  const [emailDeliveryOff, setEmailDeliveryOff] = useState(false);
  // Until the config read settles the page claims no send and offers none:
  // the read may yet say no mail leaves this deployment.
  const [deliveryKnown, setDeliveryKnown] = useState(false);
  useEffect(() => {
    let cancelled = false;
    Promise.resolve()
      .then(() => getAuthConfig())
      .then((config) => {
        if (!cancelled) setEmailDeliveryOff(config?.features?.emailDelivery === false);
      })
      .catch(() => {
        // Delivery unknown: keep the page as it is.
      })
      .finally(() => {
        if (!cancelled) setDeliveryKnown(true);
      });
    return () => {
      cancelled = true;
    };
  }, [getAuthConfig]);

  const [resending, setResending] = useState(false);
  const [resent, setResent] = useState(false);
  // Persistent error state: the server now reports a real failure when the
  // verification email can't be sent (e.g. no transport configured) instead
  // of silently succeeding, so surface it on the screen — not just a toast —
  // so the user understands why no email arrives and isn't left stuck.
  const [resendError, setResendError] = useState<string | null>(null);

  // When the next send may go; a send (the sign-up's included) moves it on.
  const [cooldownUntil, setCooldownUntil] = useState(() =>
    sentOnArrival ? Date.now() + RESEND_COOLDOWN_SECONDS * 1000 : 0,
  );
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (cooldownUntil <= Date.now()) return undefined;
    const timer = setInterval(() => {
      const at = Date.now();
      setNow(at);
      if (at >= cooldownUntil) clearInterval(timer);
    }, 1000);
    return () => clearInterval(timer);
  }, [cooldownUntil]);
  const cooldown = Math.max(0, Math.ceil((cooldownUntil - now) / 1000));

  const [code, setCode] = useState('');
  const [verifying, setVerifying] = useState(false);
  const [codeError, setCodeError] = useState<string | null>(null);
  const submitted = useRef<string | null>(null);

  const submitCode = useCallback(
    async (value: string) => {
      if (submitted.current === value) return;
      submitted.current = value;
      setVerifying(true);
      setCodeError(null);
      try {
        const query = new URLSearchParams({ email, code: value });
        const res = await createAuthenticatedFetch()(`${AUTH_BASE}/verify-email?${query}`, {
          method: 'GET',
          credentials: 'include',
        });
        const data = (await res.json().catch(() => null)) as {
          status?: unknown;
          twoFactorRedirect?: unknown;
          error?: { code?: unknown };
          code?: unknown;
        } | null;
        // The link's own receipt, or its second-factor challenge (the address
        // is verified; the sign-in waits for the second factor).
        if (res.ok && (data?.status === true || data?.twoFactorRedirect === true)) {
          window.location.assign(verificationCallbackURL(redirect) ?? withConsoleBaseRootRelative('/'));
          return;
        }
        const errorCode = typeof data?.error?.code === 'string' ? data.error.code : data?.code;
        const refusal = typeof errorCode === 'string' ? CODE_REFUSAL_KEYS[errorCode] : undefined;
        setCodeError(
          refusal
            ? t(refusal.key, { defaultValue: refusal.defaultValue })
            : t('auth.verifyEmail.codeFailed', {
                defaultValue: 'The code could not be checked. Try again, or use the link in the email.',
              }),
        );
      } catch {
        setCodeError(
          t('auth.verifyEmail.codeFailed', {
            defaultValue: 'The code could not be checked. Try again, or use the link in the email.',
          }),
        );
      }
      submitted.current = null;
      setCode('');
      setVerifying(false);
    },
    [email, redirect, t],
  );

  const handleCodeChange = (raw: string) => {
    const digits = raw.replace(/\D/g, '').slice(0, VERIFICATION_CODE_LENGTH);
    setCode(digits);
    if (digits.length === VERIFICATION_CODE_LENGTH) void submitCode(digits);
  };

  const handleResend = async () => {
    if (!email) {
      toast.error(
        t('auth.verifyEmail.resendFailed', {
          defaultValue: 'Cannot resend verification email',
        }),
        {
          description: t('auth.verifyEmail.emailMissing', {
            defaultValue: 'Email address is missing',
          }),
        },
      );
      return;
    }

    setResending(true);
    setResendError(null);
    try {
      // objectui#10893 — `redirect` is a router path (basename-stripped). The
      // server redirects to this value verbatim after verification, so it
      // must be resolved against the console mount first: the bare route
      // landed at the ORIGIN root, outside `/_console`. No safe target means
      // no callbackURL, and the server default applies, as it did before. A
      // hand-off `redirect` returns to the "go back to the app" landing
      // (#30157, `./handoffRedirect` rule 6).
      await sendVerificationEmail(email, verificationCallbackURL(redirect));
      setResent(true);
      const sentAt = Date.now();
      setNow(sentAt);
      setCooldownUntil(sentAt + RESEND_COOLDOWN_SECONDS * 1000);
      // The new mail's code replaces the one typed against the old mail.
      setCode('');
      setCodeError(null);
      toast.success(
        t('auth.verifyEmail.resentSuccess', {
          defaultValue: 'Verification email sent!',
        }),
        {
          description: t('auth.verifyEmail.resentDescription', {
            defaultValue: 'Please check your inbox and click the verification link.',
          }),
        },
      );
    } catch (err) {
      const description =
        (err as Error)?.message?.trim() ||
        t('auth.verifyEmail.resendUnavailable', {
          defaultValue:
            'Email delivery may not be configured for this system. Contact support if this persists.',
        });
      setResent(false);
      setResendError(description);
      toast.error(
        t('auth.verifyEmail.resendFailed', {
          defaultValue: 'Cannot resend verification email',
        }),
        { description },
      );
    } finally {
      setResending(false);
    }
  };

  const handleBackToLogin = () => {
    const search = redirect ? `?redirect=${encodeURIComponent(redirect)}${handoffMarkQuery(redirect)}` : '';
    navigate(`/login${search}`);
  };

  if (emailDeliveryOff) {
    return (
      <AuthLayout>
        <Card className="border-border/60 shadow-sm shadow-primary/5 backdrop-blur supports-[backdrop-filter]:bg-card/95">
          <CardHeader className="text-center">
            <div className="mx-auto mb-4 flex size-16 items-center justify-center rounded-full bg-amber-500/10">
              <MailX className="size-8 text-amber-600 dark:text-amber-400" />
            </div>
            <CardTitle className="text-xl tracking-tight">
              {invitationArrival
                ? t('auth.verifyEmail.noDeliveryInvitationTitle', {
                    defaultValue: 'One step left: an administrator adds you',
                  })
                : t('auth.verifyEmail.noDeliveryTitle', {
                    defaultValue: "A verification email can't be sent here",
                  })}
            </CardTitle>
            <CardDescription>
              {invitationArrival
                ? t('auth.verifyEmail.noDeliveryInvitationDescription', {
                    defaultValue:
                      "This deployment doesn't send email, so your address can't be verified and the invitation can't be accepted here. Tell the person who invited you: a platform administrator opens your invitation and chooses Add to Organization Directly. Then sign in again.",
                  })
                : t('auth.verifyEmail.noDeliveryDescription', {
                    defaultValue:
                      "This deployment doesn't send email, so no verification link can reach you. Ask an administrator: they have to create your account or admit it for you.",
                  })}
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Button onClick={handleBackToLogin} variant="ghost" className="w-full">
              {t('auth.verifyEmail.backToLogin', { defaultValue: 'Back to login' })}
            </Button>
          </CardContent>
        </Card>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout>
      <Card className="border-border/60 shadow-sm shadow-primary/5 backdrop-blur supports-[backdrop-filter]:bg-card/95">
        <CardHeader className="text-center">
          <div className="mx-auto mb-4 flex size-16 items-center justify-center rounded-full bg-primary/10">
            <MailCheck className="size-8 text-primary" />
          </div>
          <CardTitle className="text-xl tracking-tight">
            {t('auth.verifyEmail.title', { defaultValue: 'Verify your email address' })}
          </CardTitle>
          <CardDescription>
            {sentOnArrival && !deliveryKnown
              ? null
              : sentOnArrival
              ? t('auth.verifyEmail.description', {
                  defaultValue:
                    'We sent a verification link and a 6-digit code to your email address. Click the link, or enter the code below.',
                })
              : email
                ? t('auth.verifyEmail.sendDescription', {
                    email,
                    defaultValue:
                      'Your email address has not been verified yet. Send a verification link to {{email}}, then click the link to verify your account.',
                  })
                : t('auth.verifyEmail.emailMissing', { defaultValue: 'Email address is missing' })}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="flex flex-col gap-4">
            {email && ((sentOnArrival && deliveryKnown) || resent) ? (
              <p className="text-center text-sm text-muted-foreground">
                {t('auth.verifyEmail.sentTo', { defaultValue: 'Sent to:' })}{' '}
                <span className="font-medium text-foreground">{email}</span>
              </p>
            ) : null}

            {resendError ? (
              <div
                role="alert"
                className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive"
              >
                <p className="font-medium">
                  {t('auth.verifyEmail.resendFailed', {
                    defaultValue: 'Cannot resend verification email',
                  })}
                </p>
                <p className="mt-1 text-destructive/90">{resendError}</p>
              </div>
            ) : null}

            {email ? (
              <div className="flex flex-col gap-2">
                <Label htmlFor="verification-code">
                  {t('auth.verifyEmail.codeLabel', { defaultValue: 'Or enter the 6-digit code from the email' })}
                </Label>
                <Input
                  id="verification-code"
                  name="verification-code"
                  value={code}
                  onChange={(event) => handleCodeChange(event.target.value)}
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  pattern="[0-9]*"
                  maxLength={VERIFICATION_CODE_LENGTH + 8}
                  disabled={verifying}
                  aria-invalid={codeError ? true : undefined}
                  aria-describedby={codeError ? 'verification-code-error' : undefined}
                  className="text-center font-mono text-lg tracking-[0.5em]"
                />
                {codeError ? (
                  <p id="verification-code-error" role="alert" className="text-sm text-destructive">
                    {codeError}
                  </p>
                ) : null}
              </div>
            ) : null}

            <Button
              onClick={handleResend}
              disabled={!deliveryKnown || resending || cooldown > 0}
              className="w-full"
              variant={resent ? 'outline' : 'default'}
            >
              {resending ? (
                <>
                  <RefreshCw className="mr-2 size-4 animate-spin" />
                  {t('auth.verifyEmail.resending', { defaultValue: 'Sending…' })}
                </>
              ) : cooldown > 0 ? (
                t('auth.verifyEmail.resendIn', {
                  seconds: cooldown,
                  defaultValue: 'Resend in {{seconds}}s',
                })
              ) : (
                <>
                  <RefreshCw className="mr-2 size-4" />
                  {sentOnArrival || resent
                    ? t('auth.verifyEmail.resendButton', {
                        defaultValue: 'Resend verification email',
                      })
                    : t('auth.verifyEmail.sendButton', {
                        defaultValue: 'Send verification email',
                      })}
                </>
              )}
            </Button>

            <div className="relative">
              <div className="absolute inset-0 flex items-center">
                <span className="w-full border-t" />
              </div>
              <div className="relative flex justify-center text-xs uppercase">
                <span className="bg-card px-2 text-muted-foreground">
                  {t('auth.verifyEmail.or', { defaultValue: 'Or' })}
                </span>
              </div>
            </div>

            <Button onClick={handleBackToLogin} variant="ghost" className="w-full">
              {t('auth.verifyEmail.backToLogin', { defaultValue: 'Back to login' })}
            </Button>

            {(sentOnArrival && deliveryKnown) || resent ? (
              <p className="text-center text-xs text-muted-foreground">
                {t('auth.verifyEmail.checkSpam', {
                  defaultValue:
                    "Didn't receive the email? Check your spam folder or contact support.",
                })}
              </p>
            ) : null}
          </div>
        </CardContent>
      </Card>
    </AuthLayout>
  );
}

export default VerifyEmailPromptPage;
