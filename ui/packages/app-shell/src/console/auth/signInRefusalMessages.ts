/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import type { PasswordLengthRule } from '@object-ui/auth';
import type { TranslateFn } from '@object-ui/i18n';

/**
 * Sign-in refusal `code` → localized text, for `LoginForm`'s `errorMessages`.
 *
 * `LoginForm` falls back to the server's own `message` for a code missing
 * here, and that message is English in every language. It is the one map both
 * login pages pass — the console app's and `DefaultLoginPage` (objectui#11058),
 * the sign-in twin of `signUpRefusalMessages`. The console page's extra
 * handling of `EMAIL_NOT_VERIFIED` (a redirect to its own verify-email route,
 * run from `onError`) is page behaviour, not text, so it stays on that page.
 *
 * `emailDelivery` is the public auth config's `features.emailDelivery`: on an
 * explicit `false` no reset mail leaves this deployment, so the wrong-password
 * copy sends the person to an administrator instead of promising a reset that
 * cannot arrive. Absent (an older server, or a config not read yet) keeps the
 * reset promise, as the forgot-password form does.
 *
 * A key spelled `CODE:cause` answers a refusal whose body names that cause in
 * `details.cause`; `LoginForm` tries it before the bare code (objectstack#32432).
 */
export interface SignInRefusalContext {
  emailDelivery?: boolean;
}

export function signInRefusalMessages(
  t: TranslateFn,
  context: SignInRefusalContext = {},
): Record<string, string> {
  return {
    // ADR-0069 D2: by default the server refuses a locked account with this
    // same code, so the copy names the pause and the way out of it.
    INVALID_EMAIL_OR_PASSWORD:
      context.emailDelivery === false
        ? t('auth.login.errors.invalidCredentialsNoMail', {
            defaultValue:
              'Invalid email or password. After several failed attempts, sign-in is paused for a while. Forgot your password? Ask your administrator to reset it.',
          })
        : t('auth.login.errors.invalidCredentials', {
            defaultValue:
              'Invalid email or password. After several failed attempts, sign-in is paused for a while. Forgot your password? Reset it to sign in right away.',
          }),
    EMAIL_NOT_VERIFIED: t('auth.login.errors.emailNotVerified', {
      defaultValue: 'Please verify your email address before signing in.',
    }),
    // objectstack#32432 — the account's identity provider deactivated it
    // through SCIM: plugin-auth answers better-auth's `BANNED_USER` with
    // `details.cause: 'scim_deactivated'`. An administrator's ban has no
    // cause and keeps the server's own wording.
    'BANNED_USER:scim_deactivated': t('auth.login.errors.accountDeactivated', {
      defaultValue: 'Your account has been deactivated by your organization. Contact your administrator.',
    }),
    // objectstack#29105 — refusals of the two-factor step (better-auth's
    // `twoFactor()` codes). A wrong code is shown on the step itself; a spent
    // or expired challenge (the third and fourth) on the password step it
    // returns to.
    INVALID_CODE: t('auth.login.errors.twoFactorInvalidCode', {
      defaultValue: 'That code is not valid. Check your authenticator app and try again.',
    }),
    INVALID_BACKUP_CODE: t('auth.login.errors.twoFactorInvalidBackupCode', {
      defaultValue: 'That backup code is not valid or has already been used.',
    }),
    TOO_MANY_ATTEMPTS_REQUEST_NEW_CODE: t('auth.login.errors.twoFactorTooManyAttempts', {
      defaultValue: 'Too many incorrect codes. Sign in with your password again.',
    }),
    INVALID_TWO_FACTOR_COOKIE: t('auth.login.errors.twoFactorExpired', {
      defaultValue: 'This sign-in has expired. Sign in with your password again.',
    }),
    ACCOUNT_TEMPORARILY_LOCKED: t('auth.login.errors.twoFactorLocked', {
      defaultValue: 'Too many failed attempts. Your account is temporarily locked. Try again later.',
    }),
    // objectstack#34171 — a cloud-managed runtime refuses the password sign-in
    // with 409 `RESOURCE_CONFLICT` (plugin-auth `cloudManagedRefusal`, and the
    // hosted relay in front of it): its people sign in through its identity
    // provider, whose button the page draws above the form. Self-hosted
    // deployments never answer this code on sign-in.
    RESOURCE_CONFLICT: t('auth.login.errors.managedPasswordSignIn', {
      defaultValue:
        "This deployment signs you in through its identity provider, so a password can't be used here. Use the identity provider's button above to sign in.",
    }),
  };
}

/**
 * Refusal `code` → localized text for the doors that request, reset or set a
 * password: the forgot-password form's `errorMessages`, the reset-password
 * page and the set-password page (objectstack#34171).
 *
 * Three plugin-auth producers answer 409 `RESOURCE_CONFLICT` on these doors,
 * and the sentence is true for the reader of each: the person signs in through
 * the identity provider, and no local password is set or reset here for them.
 *
 *   - `cloud-managed.ts`: a cloud-managed runtime sets or resets no local
 *     password for anyone (and the hosted relay in front of it answers the same).
 *   - `sso-only-local-password.ts`: on a self-hosted deployment in SSO-only
 *     mode, an account the identity provider provisions has no local password
 *     set or reset (`reset-password`, `set-initial-password`).
 *   - `pending-sso-marker.ts`: a pending SSO person, added ahead of a first
 *     single sign-on, in every mode.
 *
 * The sentence sends the person to the identity provider's button on the
 * sign-in page. It is kept apart from `signInRefusalMessages` on purpose:
 * that map's two-factor sentences (`INVALID_CODE`, …) describe the sign-in step
 * and would be wrong on a reset door. Any other code keeps the server's text.
 *
 * `rule` is the password length rule the server serves
 * (`usePasswordLengthRule` from `@object-ui/auth`, objectstack#40443). With it,
 * `PASSWORD_TOO_SHORT` names the served minimum and `PASSWORD_TOO_LONG` the
 * served maximum: the server's refusal and the form's own check before submit
 * read the same sentence. A bound the server does not serve gets no numbered
 * sentence, since the fallback number may not be the server's.
 */
export function passwordDoorRefusalMessages(
  t: TranslateFn,
  rule?: PasswordLengthRule,
): Record<string, string> {
  return {
    RESOURCE_CONFLICT: t('auth.login.errors.managedPasswordReset', {
      defaultValue:
        "This deployment signs you in through its identity provider, so no password is set or reset here. Sign in with the identity provider's button on the sign-in page.",
    }),
    ...(rule?.served
      ? {
          PASSWORD_TOO_SHORT: t('auth.passwordRule.tooShort', {
            defaultValue: 'This password is too short. Use at least {{min}} characters.',
            min: rule.min,
          }),
        }
      : {}),
    ...(rule?.max !== undefined
      ? {
          PASSWORD_TOO_LONG: t('auth.passwordRule.tooLong', {
            defaultValue: 'This password is too long. Use at most {{max}} characters.',
            max: rule.max,
          }),
        }
      : {}),
  };
}

