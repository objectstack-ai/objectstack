/**
 * ResetPasswordPage — Console-hosted "set a new password" surface.
 *
 * Ported from `framework/apps/account/src/routes/reset-password.tsx`.
 * The reset token is carried in `?token=` (better-auth's standard
 * format). On submit we call `useAuth().resetPassword(token, password)`
 * and route to `/login` on success.
 */

import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import { readPasswordLengthRule, servedPasswordLengthProblem, useAuth, usePasswordLengthRule } from '@object-ui/auth';
import { useObjectTranslation } from '@object-ui/i18n';
import { passwordDoorRefusalMessages } from '@object-ui/app-shell';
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

/** A phone (below `sm`) gets the 44 px touch-target floor; wider screens keep 40 px. */
const PHONE_TARGET_CLASS = 'min-h-[44px] sm:min-h-0';

/** The line under the new-password field stating the served minimum. */
const RULE_HINT_ID = 'new-password-rule';

export function ResetPasswordPage() {
  const { t } = useObjectTranslation();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const token = params.get('token');
  const { resetPassword } = useAuth();
  // The length rule the server serves (objectstack#40443): stated under the
  // field and checked before submit; absent, the field keeps the minimum of 8.
  const { rule: servedRule } = usePasswordLengthRule();
  // A server length refusal means the rule read is stale: from then on the
  // form states and checks no number, as when none is served.
  const [ruleStale, setRuleStale] = useState(false);
  const rule = ruleStale ? readPasswordLengthRule(null) : servedRule;
  // The check before submit names the served bounds. A server length refusal
  // means the rule moved since the config was read, so it names no number.
  const ruleRefusals = passwordDoorRefusalMessages(t, rule);
  const refusals = passwordDoorRefusalMessages(t);
  const ruleHint = rule.served
    ? t('auth.passwordRule.atLeast', { defaultValue: 'Use at least {{min}} characters.', min: rule.min })
    : undefined;

  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (newPassword !== confirmPassword) {
      toast.error(
        t('auth.resetPassword.passwordsMismatch', {
          defaultValue: 'Passwords do not match',
        }),
      );
      return;
    }
    const lengthProblem = servedPasswordLengthProblem(newPassword, rule);
    const lengthRefusal =
      lengthProblem && ruleRefusals[lengthProblem === 'too_short' ? 'PASSWORD_TOO_SHORT' : 'PASSWORD_TOO_LONG'];
    if (lengthRefusal) {
      toast.error(lengthRefusal);
      return;
    }
    if (!token) {
      toast.error(
        t('auth.resetPassword.missingToken', {
          defaultValue: 'Reset link is missing or expired',
        }),
      );
      return;
    }
    setSubmitting(true);
    try {
      await resetPassword(token, newPassword);
      toast.success(
        t('auth.resetPassword.success', { defaultValue: 'Password updated' }),
      );
      navigate('/login');
    } catch (err) {
      // A refusal with a known code shows its localized sentence: a
      // cloud-managed runtime refuses this door with 409 RESOURCE_CONFLICT
      // (objectstack#34171). Any other refusal keeps the server's text.
      const code = (err as Error & { code?: string }).code;
      if (code === 'PASSWORD_TOO_SHORT' || code === 'PASSWORD_TOO_LONG') setRuleStale(true);
      toast.error(
        t('auth.resetPassword.failed', { defaultValue: 'Reset failed' }),
        { description: (code && refusals[code]) || (err as Error).message },
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AuthLayout>
      <Card className="border-border/60 shadow-sm shadow-primary/5 backdrop-blur supports-[backdrop-filter]:bg-card/95">
        <CardHeader className="text-center">
          <CardTitle className="text-xl tracking-tight">
            {t('auth.resetPassword.title', { defaultValue: 'Set a new password' })}
          </CardTitle>
          <CardDescription>
            {t('auth.resetPassword.description', {
              defaultValue: 'Choose a password you have not used before.',
            })}
          </CardDescription>
        </CardHeader>
        <CardContent>
          {!token ? (
            <p className="text-center text-sm text-muted-foreground">
              {t('auth.resetPassword.invalidToken', {
                defaultValue: 'This reset link is invalid or has expired.',
              })}{' '}
              <Link
                to="/forgot-password"
                className="font-medium text-primary underline-offset-4 hover:underline"
              >
                {t('auth.resetPassword.requestNewLink', {
                  defaultValue: 'Request a new link',
                })}
              </Link>
            </p>
          ) : (
            <form onSubmit={handleSubmit} className="flex flex-col gap-4">
              <div className="flex flex-col gap-2">
                <Label htmlFor="new-password">
                  {t('auth.resetPassword.newPassword', { defaultValue: 'New password' })}
                </Label>
                <Input
                  id="new-password"
                  className={PHONE_TARGET_CLASS}
                  type="password"
                  autoComplete="new-password"
                  required
                  minLength={rule.min}
                  aria-describedby={ruleHint ? RULE_HINT_ID : undefined}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                />
                {ruleHint ? (
                  <p id={RULE_HINT_ID} className="text-xs text-muted-foreground">
                    {ruleHint}
                  </p>
                ) : null}
              </div>
              <div className="flex flex-col gap-2">
                <Label htmlFor="confirm-password">
                  {t('auth.resetPassword.confirmPassword', {
                    defaultValue: 'Confirm password',
                  })}
                </Label>
                <Input
                  id="confirm-password"
                  className={PHONE_TARGET_CLASS}
                  type="password"
                  autoComplete="new-password"
                  required
                  minLength={rule.min}
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                />
              </div>
              <Button type="submit" className={`w-full ${PHONE_TARGET_CLASS}`} disabled={submitting}>
                {submitting
                  ? t('auth.resetPassword.submitting', { defaultValue: 'Updating…' })
                  : t('auth.resetPassword.submit', { defaultValue: 'Update password' })}
              </Button>
            </form>
          )}
        </CardContent>
      </Card>
    </AuthLayout>
  );
}

export default ResetPasswordPage;
