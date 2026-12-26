/**
 * User Profile Page
 *
 * Allows the authenticated user to view and edit their profile,
 * change their password, and manage account settings.
 */

import React, { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import {
  useAuth,
  usePasswordLengthRule,
  readPasswordLengthRule,
  refusalSentence,
  refusalText,
  servedPasswordLengthProblem,
  getUserInitials,
  useWorkspaceAdminStatus,
  ORG_ROLE_ADMIN,
  ORG_ROLE_MEMBER,
  ORG_ROLE_LABELS,
} from '@object-ui/auth';
import {
  Button,
  Checkbox,
  Input,
  Label,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  CardDescription,
  Avatar,
  AvatarImage,
  AvatarFallback,
  Badge,
  Alert,
  AlertDescription,
} from '@object-ui/components';
import { useUpload, ImageCropperDialog } from '@object-ui/fields';
import { ConsoleColumnPage, passwordDoorRefusalMessages } from '@object-ui/app-shell';
import { useDisplayLocale, useObjectTranslation, type TranslateFn } from '@object-ui/i18n';
import {
  nativeGetAppLock,
  nativeHostCan,
  nativeOpenAppLockSettings,
  useNativeHost,
  type NativeAppLock,
} from '@object-ui/mobile';
import {
  CheckCircle2,
  AlertCircle,
  User,
  Lock,
  Upload,
  Loader2,
  X,
  Fingerprint,
  ChevronRight,
} from 'lucide-react';

/**
 * The access the console resolves for the signed-in user, as a translated word
 * — or `null` while that answer is still settling (objectui#11866).
 *
 * The source is `useWorkspaceAdminStatus`, the same verdict every console gate
 * acts on (Setup, Studio, the marketplace, the storage and read-rate banners).
 * ⛔ Not the session's `user.role`: that is better-auth's own scalar, which the
 * server deliberately no longer overwrites, so a platform administrator whose
 * standing comes from the posture rung (`isPlatformAdmin`) still carries
 * better-auth's default there and the page used to tell them they were a
 * plain "user". The hook reads the rung, the membership row and the narrow
 * `positions[]` vocabulary — what the console actually grants on.
 *
 * The words are the console's existing membership-grade labels
 * (`ORG_ROLE_LABELS`, the one list the organization screens read), because
 * the verdict is the same two-way grade those screens print: an administrator
 * of this workspace, or a member of it. No second vocabulary is introduced.
 *
 * Before the verdict settles (`isResolved` false), this answers `null` and the
 * page shows nothing: "not an admin yet" is not "not an admin", and a word the
 * page would have to take back is worse than a blank.
 */
function useResolvedAccessLabel(t: TranslateFn): string | null {
  const { isAdmin, isResolved } = useWorkspaceAdminStatus();
  if (!isResolved) return null;
  const label = ORG_ROLE_LABELS[isAdmin ? ORG_ROLE_ADMIN : ORG_ROLE_MEMBER];
  return t(label.key, { defaultValue: label.defaultValue });
}

/**
 * The stored profile picture (objectstack#39752, ruling C): a square, its edge
 * at most {@link AVATAR_EDGE} pixels, as JPEG. Whatever photo is picked, the
 * person crops it to a square and the browser shrinks it before upload, so a
 * stored avatar is a few kilobytes: small enough for a notification mail to
 * carry inline (the mail leaves out a picture over 64 KiB) and quick to load
 * wherever an avatar is drawn.
 */
const AVATAR_EDGE = 256;
const AVATAR_TYPE = 'image/jpeg';
const AVATAR_NAME = 'avatar.jpg';

export function ProfilePage() {
  const { t } = useObjectTranslation();
  const { user, updateUser, isLoading, changePassword, setInitialPassword, hasLocalPassword } = useAuth();
  const accessLabel = useResolvedAccessLabel(t);
  const { upload } = useUpload();
  const [name, setName] = useState(user?.name ?? '');
  const [error, setError] = useState<string | null>(null);
  const avatarInputRef = useRef<HTMLInputElement>(null);
  const [avatarUploading, setAvatarUploading] = useState(false);
  const [avatarError, setAvatarError] = useState<string | null>(null);
  // The picked photo, as an object URL, while the crop dialog is open.
  const [cropSource, setCropSource] = useState<string | null>(null);

  // Sync local `name` state when the user object arrives or changes.
  // useState's initial value is only evaluated on first render, so when
  // this component mounts under <Suspense> (e.g. via the Account App's
  // `account:profile_card` registry entry) before AuthProvider has
  // resolved, `user` is null and `name` stays empty until we sync it.
  useEffect(() => {
    setName(user?.name ?? '');
  }, [user?.name]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    try {
      await updateUser({ name });
      // [#40303 item 1] A save says so where every settings form does: a toast.
      toast.success(t('profile.info.saved', { defaultValue: 'Profile updated successfully.' }));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  // The picked photo is never uploaded as it is: it opens the crop dialog.
  const handleAvatarFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (avatarInputRef.current) avatarInputRef.current.value = '';
    if (!file) return;
    setAvatarError(null);
    setCropSource(URL.createObjectURL(file));
  };

  // Leaving the page with the dialog open frees the picked photo too.
  useEffect(() => {
    if (!cropSource) return undefined;
    return () => URL.revokeObjectURL(cropSource);
  }, [cropSource]);

  // Closing drops the source; the effect above frees its object URL.
  const closeCrop = () => setCropSource(null);

  const handleAvatarCropped = async (blob: Blob) => {
    closeCrop();
    setAvatarUploading(true);
    setAvatarError(null);
    try {
      const result = await upload(new File([blob], AVATAR_NAME, { type: AVATAR_TYPE }));
      await updateUser({ image: result.url });
      toast.success(t('profile.avatar.updated', { defaultValue: 'Photo updated.' }));
    } catch (err) {
      setAvatarError(err instanceof Error ? err.message : String(err));
    } finally {
      setAvatarUploading(false);
    }
  };

  const handleAvatarRemove = async () => {
    setAvatarUploading(true);
    setAvatarError(null);
    try {
      await updateUser({ image: null as unknown as string });
      toast.success(t('profile.avatar.removed', { defaultValue: 'Photo removed.' }));
    } catch (err) {
      setAvatarError(err instanceof Error ? err.message : String(err));
    } finally {
      setAvatarUploading(false);
    }
  };

  if (!user) return null;

  return (
    // ADR-0167 D1 (objectstack#41436): a settings page is a column page, its
    // title the one `h1` in a centred 720px column (a form); the bar names it.
    <ConsoleColumnPage
      title={t('profile.title', { defaultValue: 'Profile' })}
      subtitle={t('profile.subtitle', { defaultValue: 'Manage your account settings' })}
      width={720}
      bodyClassName="flex flex-col gap-4 sm:gap-6"
    >
      {/* Avatar & Identity */}
      <Card>
        <CardContent className="pt-6">
          <div className="flex items-center gap-4">
            <Avatar className="h-16 w-16">
              <AvatarImage src={user.image ?? undefined} alt={user.name ?? t('user.unnamed', { defaultValue: 'User' })} />
              <AvatarFallback className="text-lg bg-primary text-primary-foreground">
                {getUserInitials(user)}
              </AvatarFallback>
            </Avatar>
            <div className="min-w-0 flex-1">
              <p className="text-lg font-semibold truncate">{user.name ?? t('user.unnamed', { defaultValue: 'User' })}</p>
              <p className="text-sm text-muted-foreground truncate">{user.email}</p>
              {accessLabel !== null && (
                <Badge variant="secondary" className="mt-1" data-testid="profile-access-badge">
                  {accessLabel}
                </Badge>
              )}
            </div>
            <div className="flex flex-col gap-2 shrink-0">
              <input
                ref={avatarInputRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={handleAvatarFile}
                data-testid="profile-avatar-file"
              />
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={avatarUploading}
                onClick={() => avatarInputRef.current?.click()}
                data-testid="profile-avatar-upload-btn"
              >
                {avatarUploading ? (
                  <Loader2 className="me-2 h-4 w-4 animate-spin" />
                ) : (
                  <Upload className="me-2 h-4 w-4" />
                )}
                {user.image
                  ? t('profile.avatar.replace', { defaultValue: 'Replace' })
                  : t('profile.avatar.upload', { defaultValue: 'Upload' })}
              </Button>
              {user.image && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={avatarUploading}
                  onClick={handleAvatarRemove}
                  data-testid="profile-avatar-remove-btn"
                >
                  <X className="me-2 h-4 w-4" />
                  {t('profile.avatar.remove', { defaultValue: 'Remove' })}
                </Button>
              )}
            </div>
          </div>
          {avatarError && (
            <Alert variant="destructive" className="mt-4">
              <AlertCircle className="h-4 w-4" />
              <AlertDescription>{avatarError}</AlertDescription>
            </Alert>
          )}
          {cropSource && (
            <ImageCropperDialog
              open
              onOpenChange={(o) => !o && closeCrop()}
              src={cropSource}
              aspectRatio={1}
              maxOutputSize={AVATAR_EDGE}
              outputType={AVATAR_TYPE}
              outputName={AVATAR_NAME}
              onConfirm={handleAvatarCropped}
            />
          )}
        </CardContent>
      </Card>

      {/* Personal Information */}
      <Card>
        <CardHeader>
          <div className="flex items-center gap-2">
            <User className="h-4 w-4 text-muted-foreground" />
            <CardTitle className="text-base sm:text-lg">
              {t('profile.info.title', { defaultValue: 'Personal Information' })}
            </CardTitle>
          </div>
          <CardDescription>
            {t('profile.info.description', { defaultValue: 'Update your name and view account details' })}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSave} className="space-y-4">
            {error && (
              <Alert variant="destructive">
                <AlertCircle className="h-4 w-4" />
                <AlertDescription>{error}</AlertDescription>
              </Alert>
            )}

            <div className="space-y-2">
              <Label htmlFor="profile-name">{t('profile.info.name', { defaultValue: 'Name' })}</Label>
              <Input
                id="profile-name"
                type="text"
                value={name}
                onChange={(e: React.ChangeEvent<HTMLInputElement>) => setName(e.target.value)}
                required
                aria-required="true"
                disabled={isLoading}
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="profile-email">{t('profile.info.email', { defaultValue: 'Email' })}</Label>
              <Input
                id="profile-email"
                type="email"
                value={user.email}
                disabled
                className="bg-muted text-muted-foreground"
              />
              <p className="text-xs text-muted-foreground">
                {t('profile.info.emailImmutable', { defaultValue: 'Email cannot be changed.' })}
              </p>
            </div>

            {accessLabel !== null && (
              <div className="space-y-2">
                <Label htmlFor="profile-role">{t('profile.info.role', { defaultValue: 'Role' })}</Label>
                <Input
                  id="profile-role"
                  type="text"
                  value={accessLabel}
                  disabled
                  className="bg-muted text-muted-foreground"
                />
              </div>
            )}

            <Button type="submit" disabled={isLoading} className="w-full sm:w-auto">
              {isLoading
                ? t('profile.saving', { defaultValue: 'Saving…' })
                : t('profile.info.save', { defaultValue: 'Save Changes' })}
            </Button>
          </form>
        </CardContent>
      </Card>

      {/* App lock — the mobile shell's own setting, shown only inside a shell that offers it */}
      <AppLockCard />

      {/* Password Change */}
      <PasswordCard
        changePassword={changePassword}
        setInitialPassword={setInitialPassword}
        hasLocalPassword={hasLocalPassword}
      />
    </ConsoleColumnPage>
  );
}

/**
 * The timeout as a localized duration ("5 minutes", "1 hour"), in the largest
 * whole unit. `Intl` names the unit and its plural, so no locale pack carries
 * a count family for it. The unit is named in the sentence's own language (the
 * UI language); a tag `Intl` refuses falls back to the display locale.
 */
function formatLockTimeout(seconds: number, sentenceLocale: string, displayLocale: string): string {
  const [value, unit] =
    seconds % 3600 === 0 ? [seconds / 3600, 'hour'] : seconds % 60 === 0 ? [seconds / 60, 'minute'] : [seconds, 'second'];
  const options: Intl.NumberFormatOptions = { style: 'unit', unit, unitDisplay: 'long' };
  try {
    return new Intl.NumberFormat(sentenceLocale, options).format(value);
  } catch {
    return new Intl.NumberFormat(displayLocale, options).format(value);
  }
}

/**
 * The mobile shell's app lock (objectstack-ai/mobile `docs/HYBRID-SHELL.md`,
 * "App lock"), as one row that opens the shell's native settings screen.
 *
 * - Read-only by ruling (objectstack-ai/mobile#145, option A): the lock changes
 *   only on the native screen, behind biometrics. ⛔ No Console-side toggle, and
 *   no bridge call here writes anything.
 * - Drawn only when the shell announces and carries `openAppLockSettings`. A
 *   plain browser, or a shell older than the app lock, draws nothing.
 * - The state comes from `getAppLock()`. No event announces a change, so it is
 *   read again whenever the page is shown: on mount, when the document becomes
 *   visible again, and when the window regains focus. A read the shell does not
 *   answer leaves the row without a state line rather than guessing one.
 */
function AppLockCard() {
  const { t, language } = useObjectTranslation();
  const displayLocale = useDisplayLocale();
  const available = nativeHostCan(useNativeHost(), 'openAppLockSettings');
  const [lock, setLock] = useState<NativeAppLock | null>(null);

  useEffect(() => {
    if (!available) return;
    let latest = 0;
    let mounted = true;
    const read = () => {
      const seq = ++latest;
      void nativeGetAppLock().then((result) => {
        // Only the newest read lands: two reads in flight may answer out of order.
        if (!mounted || seq !== latest) return;
        setLock(result.status === 'ok' ? result.value : null);
      });
    };
    const onVisibility = () => {
      if (document.visibilityState === 'visible') read();
    };
    read();
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('focus', read);
    return () => {
      mounted = false;
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('focus', read);
    };
  }, [available]);

  if (!available) return null;

  const state =
    lock === null
      ? null
      : !lock.enabled
        ? t('profile.appLock.off', { defaultValue: 'Off' })
        : lock.timeoutSeconds <= 0
          ? t('profile.appLock.onImmediately', { defaultValue: 'On, locks as soon as you leave the app' })
          : t('profile.appLock.onAfter', {
              defaultValue: 'On, locks {{duration}} after you leave the app',
              duration: formatLockTimeout(lock.timeoutSeconds, language || displayLocale, displayLocale),
            });

  return (
    <Card data-testid="profile-app-lock">
      <button
        type="button"
        onClick={() => void nativeOpenAppLockSettings()}
        className="flex w-full min-h-11 items-center gap-3 rounded-[inherit] px-4 py-4 text-start hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:px-6"
        data-testid="profile-app-lock-row"
      >
        <Fingerprint className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        <span className="min-w-0 flex-1">
          <span className="block text-base font-semibold sm:text-lg">
            {t('profile.appLock.title', { defaultValue: 'App lock' })}
          </span>
          {state !== null && (
            <span className="block text-sm text-muted-foreground" data-testid="profile-app-lock-state">
              {state}
            </span>
          )}
        </span>
        <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
      </button>
    </Card>
  );
}

interface PasswordCardProps {
  changePassword: ReturnType<typeof useAuth>['changePassword'];
  setInitialPassword: (newPassword: string) => Promise<void>;
  hasLocalPassword: () => Promise<boolean>;
  highlight?: boolean;
  onPasswordSet?: () => void;
}

function PasswordCard({ changePassword, setInitialPassword, hasLocalPassword, highlight, onPasswordSet }: PasswordCardProps) {
  const { t, language } = useObjectTranslation();
  const [hasPassword, setHasPassword] = useState<boolean | null>(null);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  // Ticked to start with, as the `change_my_password` action declares it.
  const [signOutOthers, setSignOutOthers] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  // The length rule the server serves (objectstack#40443): stated under the
  // field and checked before submit; absent, the minimum of 8 and its sentence
  // stay as before.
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

  useEffect(() => {
    let cancelled = false;
    hasLocalPassword()
      .then((value) => { if (!cancelled) setHasPassword(value); })
      .catch(() => { if (!cancelled) setHasPassword(false); });
    return () => { cancelled = true; };
  }, [hasLocalPassword]);

  const reset = () => {
    setCurrentPassword('');
    setNewPassword('');
    setConfirmPassword('');
    setSignOutOthers(true);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccess(null);

    const lengthProblem = servedPasswordLengthProblem(newPassword, rule);
    if (lengthProblem) {
      setError(ruleRefusals[lengthProblem === 'too_short' ? 'PASSWORD_TOO_SHORT' : 'PASSWORD_TOO_LONG']);
      return;
    }
    if (newPassword.length < rule.min) {
      setError(t('profile.password.tooShort', { defaultValue: 'Password must be at least 8 characters' }));
      return;
    }
    if (newPassword !== confirmPassword) {
      setError(t('profile.password.mismatch', { defaultValue: 'Passwords do not match' }));
      return;
    }

    setSubmitting(true);
    try {
      if (hasPassword) {
        if (!currentPassword) {
          setError(t('profile.password.enterCurrent', { defaultValue: 'Enter your current password' }));
          setSubmitting(false);
          return;
        }
        await changePassword(currentPassword, newPassword, { revokeOtherSessions: signOutOthers });
        setSuccess(t('profile.password.changed', { defaultValue: 'Password changed.' }));
      } else {
        await setInitialPassword(newPassword);
        setSuccess(t('profile.password.localSet', {
          defaultValue: 'Local password set. You can now sign in with email and password.',
        }));
        setHasPassword(true);
        onPasswordSet?.();
      }
      reset();
    } catch (err) {
      // A refusal's `code` picks the localized sentence, as on the set-password
      // and reset-password pages: a cloud-managed runtime, an SSO-only account
      // or a pending SSO person refuses both doors with 409
      // `RESOURCE_CONFLICT`, whose server text is English in every language.
      // Any other code keeps the server's own message: in English as it is,
      // and in another language the sentence the server wrote for it, in the
      // console's language. The page's own sentence comes first, so a code reads
      // the same on all of these pages.
      const code = err instanceof Error ? (err as Error & { code?: string }).code : undefined;
      if (code === 'PASSWORD_TOO_SHORT' || code === 'PASSWORD_TOO_LONG') setRuleStale(true);
      if (!(err instanceof Error)) setError(String(err));
      else if (/^en\b/i.test(language)) setError(refusalText(err, refusals));
      else {
        const wrongPassword = t('auth.remediation.password.wrongPassword', {
          defaultValue: 'The password you entered is incorrect. Check it and try again.',
        });
        const { userMessage } = err as Error & { userMessage?: string };
        setError(refusalSentence(err, { ...refusals, INVALID_PASSWORD: wrongPassword }) ?? userMessage ?? err.message);
      }
    } finally {
      setSubmitting(false);
    }
  };

  // Loading state — keep the card visible to avoid layout shift.
  const initializing = hasPassword === null;

  return (
    <Card className={highlight ? 'ring-2 ring-amber-300 dark:ring-amber-700' : undefined}>
      <CardHeader>
        <div className="flex items-center gap-2">
          <Lock className="h-4 w-4 text-muted-foreground" />
          <CardTitle className="text-base sm:text-lg">
            {hasPassword
              ? t('profile.password.changeTitle', { defaultValue: 'Change Password' })
              : t('profile.password.setTitle', { defaultValue: 'Set Local Password' })}
          </CardTitle>
        </div>
        <CardDescription>
          {hasPassword
            ? t('profile.password.changeDescription', {
                defaultValue: 'Update the password you use to sign in.',
              })
            : t('profile.password.setDescription', {
                defaultValue:
                  'You signed in via single sign-on. Set a local password to also sign in with email and password.',
              })}
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={handleSubmit} className="space-y-4 max-w-md">
          {hasPassword && (
            <div className="space-y-2">
              <Label htmlFor="current-password">
                {t('profile.password.current', { defaultValue: 'Current password' })}
              </Label>
              <Input
                id="current-password"
                type="password"
                autoComplete="current-password"
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                disabled={submitting || initializing}
                required
              />
            </div>
          )}
          <div className="space-y-2">
            <Label htmlFor="new-password">
              {hasPassword
                ? t('profile.password.new', { defaultValue: 'New password' })
                : t('profile.password.password', { defaultValue: 'Password' })}
            </Label>
            <Input
              id="new-password"
              type="password"
              autoComplete="new-password"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              disabled={submitting || initializing}
              minLength={rule.min}
              aria-describedby={ruleHint ? 'new-password-rule' : undefined}
              required
            />
            {ruleHint ? (
              <p id="new-password-rule" className="text-xs text-muted-foreground">
                {ruleHint}
              </p>
            ) : null}
          </div>
          <div className="space-y-2">
            <Label htmlFor="confirm-password">
              {t('profile.password.confirm', { defaultValue: 'Confirm password' })}
            </Label>
            <Input
              id="confirm-password"
              type="password"
              autoComplete="new-password"
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              disabled={submitting || initializing}
              minLength={rule.min}
              required
            />
          </div>
          {hasPassword && (
            <div className="flex items-center gap-2 max-sm:min-h-11">
              <Checkbox
                id="sign-out-others"
                checked={signOutOthers}
                onCheckedChange={(checked) => setSignOutOthers(checked === true)}
                disabled={submitting || initializing}
              />
              <Label htmlFor="sign-out-others" className="font-normal">
                {t('auth.passwordChange.signOutOthers', { defaultValue: 'Sign out other devices' })}
              </Label>
            </div>
          )}

          {error && (
            <Alert variant="destructive">
              <AlertCircle className="h-4 w-4" />
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}
          {success && (
            <Alert>
              <CheckCircle2 className="h-4 w-4" />
              <AlertDescription>{success}</AlertDescription>
            </Alert>
          )}

          <Button type="submit" disabled={submitting || initializing} className="w-full sm:w-auto">
            {submitting
              ? t('profile.saving', { defaultValue: 'Saving…' })
              : hasPassword
                ? t('profile.password.changeAction', { defaultValue: 'Change password' })
                : t('profile.password.setAction', { defaultValue: 'Set password' })}
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}
