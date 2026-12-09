/**
 * SetPasswordPage — standalone, shell-less "set a local password" surface.
 *
 * Reached when a user enters via SSO-as-owner on a per-environment runtime
 * and has no `credential` account yet. The cloud `auth-proxy-plugin`
 * `sso-exchange` mints a session cookie and redirects here with `?next=`.
 *
 * This is intentionally a sibling of LoginPage / ResetPasswordPage — rendered
 * OUTSIDE ProtectedRoute and wrapped in <AuthLayout> (no console shell), which
 * is the conventional shape for an auth surface. The session cookie is already
 * present, so `setInitialPassword()` authenticates against it; the server
 * (`POST /api/v1/auth/set-initial-password`) enforces the session and rejects
 * with 409 if a local password already exists.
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

/** The line under the new-password field stating the served minimum. */
const RULE_HINT_ID = 'new-password-rule';

/** Only same-origin app paths are safe redirect targets. */
function safeNext(raw: string | null): string {
  if (!raw) return '/';
  // Reject absolute URLs and protocol-relative (`//host`) targets.
  return raw.startsWith('/') && !raw.startsWith('//') ? raw : '/';
}

export function SetPasswordPage() {
  const { t } = useObjectTranslation();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const next = safeNext(params.get('next'));
  const { user, isLoading, setInitialPassword } = useAuth();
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
        t('auth.setPassword.passwordsMismatch'),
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
    setSubmitting(true);
    try {
      await setInitialPassword(newPassword);
      toast.success(
        t('auth.setPassword.success'),
      );
      navigate(next);
    } catch (err) {
      // A refusal with a known code shows its localized sentence: a
      // cloud-managed runtime refuses this door with 409 RESOURCE_CONFLICT
      // (objectstack#34171). Any other refusal keeps the server's text.
      const code = (err as Error & { code?: string }).code;
      if (code === 'PASSWORD_TOO_SHORT' || code === 'PASSWORD_TOO_LONG') setRuleStale(true);
      toast.error(
        t('auth.setPassword.failed'),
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
            {t('auth.setPassword.title')}
          </CardTitle>
          <CardDescription>
            {t('auth.setPassword.description')}
          </CardDescription>
        </CardHeader>
        <CardContent>
          {!isLoading && !user ? (
            <p className="text-center text-sm text-muted-foreground">
              {t('auth.setPassword.noSession')}{' '}
              <Link
                to="/login"
                className="font-medium text-primary underline-offset-4 hover:underline"
              >
                {t('auth.setPassword.backToSignIn')}
              </Link>
            </p>
          ) : (
            <form onSubmit={handleSubmit} className="flex flex-col gap-4">
              {user?.email ? (
                <div className="flex flex-col gap-2">
                  <Label htmlFor="set-password-email">
                    {t('auth.setPassword.email')}
                  </Label>
                  <Input
                    id="set-password-email"
                    type="email"
                    autoComplete="username"
                    value={user.email}
                    disabled
                    className="bg-muted text-muted-foreground"
                  />
                </div>
              ) : null}
              <div className="flex flex-col gap-2">
                <Label htmlFor="new-password">
                  {t('auth.setPassword.newPassword')}
                </Label>
                <Input
                  id="new-password"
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
                  {t('auth.setPassword.confirmPassword')}
                </Label>
                <Input
                  id="confirm-password"
                  type="password"
                  autoComplete="new-password"
                  required
                  minLength={rule.min}
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                />
              </div>
              <Button type="submit" className="w-full" disabled={submitting}>
                {submitting
                  ? t('auth.setPassword.submitting')
                  : t('auth.setPassword.submit')}
              </Button>
            </form>
          )}
        </CardContent>
      </Card>
    </AuthLayout>
  );
}

export default SetPasswordPage;
