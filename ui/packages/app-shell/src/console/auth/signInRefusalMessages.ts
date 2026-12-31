/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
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
 *
 * `publicBaseUrl` is the public auth config's `features.publicBaseUrl`: the
 * `INVALID_ORIGIN` copy names it as the address to open instead. Absent, the
 * copy sends the person to the address their administrator gave them.
 */
export interface SignInRefusalContext {
  emailDelivery?: boolean;
  publicBaseUrl?: string;
}

/**
 * The `INVALID_ORIGIN` sentence: better-auth's origin check refused the request
 * because the page was opened at an address this deployment does not trust (a
 * second host name or port for the same server). `door` picks the sign-in or
 * the sign-up wording; both name the served public base URL when there is one.
 */
export function invalidOriginMessage(
  t: TranslateFn,
  door: 'login' | 'register',
  publicBaseUrl: string | undefined,
): string {
  if (door === 'register') {
    return publicBaseUrl
      ? t('auth.register.errors.invalidOrigin', {
          defaultValue:
            'This system does not accept registration from the address this page was opened at. Open this page at {{url}} and try again.',
          url: publicBaseUrl,
        })
      : t('auth.register.errors.invalidOriginNoUrl', {
          defaultValue:
            'This system does not accept registration from the address this page was opened at. Open it at the address your administrator gave you and try again.',
        });
  }
  return publicBaseUrl
    ? t('auth.login.errors.invalidOrigin', {
        defaultValue:
          'This system does not accept sign-in from the address this page was opened at. Open this page at {{url}} and try again.',
        url: publicBaseUrl,
      })
    : t('auth.login.errors.invalidOriginNoUrl', {
        defaultValue:
          'This system does not accept sign-in from the address this page was opened at. Open it at the address your administrator gave you and try again.',
      });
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
    // objectstack#47402 — the phone door's own wrong-password code, refused and
    // paused by the same rule as the email one.
    INVALID_PHONE_NUMBER_OR_PASSWORD:
      context.emailDelivery === false
        ? t('auth.login.errors.invalidPhoneCredentialsNoMail', {
            defaultValue:
              'Invalid phone number or password. After several failed attempts, sign-in is paused for a while. Forgot your password? Ask your administrator to reset it.',
          })
        : t('auth.login.errors.invalidPhoneCredentials', {
            defaultValue:
              'Invalid phone number or password. After several failed attempts, sign-in is paused for a while. Forgot your password? Reset it to sign in right away.',
          }),
    // A verification code was right, but its number belongs to no account.
    PHONE_NUMBER_NOT_EXIST: t('auth.login.errors.phoneNotRegistered', {
      defaultValue: 'No account is registered for this phone number. Check the number and try again.',
    }),
    // The number's shape, judged before a code is sent or a password is read.
    INVALID_PHONE_NUMBER: t('auth.login.errors.phoneNumberInvalid', {
      defaultValue: 'This phone number is not valid. Check the number and try again.',
    }),
    ...phoneCodeRefusalMessages(t),
    EMAIL_NOT_VERIFIED: t('auth.login.errors.emailNotVerified', {
      defaultValue: 'Please verify your email address before signing in.',
    }),
    // objectstack#32432 — the account's identity provider deactivated it
    // through SCIM: plugin-auth answers better-auth's `BANNED_USER` with
    // `details.cause: 'scim_deactivated'`.
    'BANNED_USER:scim_deactivated': t('auth.login.errors.accountDeactivated', {
      defaultValue: 'Your account has been deactivated by your organization. Contact your administrator.',
    }),
    // An administrator's ban carries no cause: the account is disabled, and
    // only an administrator can turn it back on (objectstack#40296).
    BANNED_USER: t('auth.login.errors.accountDisabled', {
      defaultValue: 'Your account has been disabled, so you cannot sign in. Ask your administrator to enable it again.',
    }),
    // objectstack#43135 — the server could not reach what a sign-in needs (its
    // database above all), so it answers 503 and judges no password.
    SERVICE_UNAVAILABLE: t('auth.login.errors.serviceUnavailable', {
      defaultValue:
        'Sign-in is temporarily unavailable because of a problem on the server. Wait a moment and try again. If it keeps happening, contact your administrator.',
    }),
    INVALID_ORIGIN: invalidOriginMessage(t, 'login', context.publicBaseUrl),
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
    // objectstack#43177 — the development seed password, submitted to a server
    // outside development mode. `PERMISSION_DENIED` alone keeps the server's text.
    'PERMISSION_DENIED:dev_seed_password': t('auth.login.errors.defaultPasswordSignIn', {
      defaultValue:
        'This is a default password meant for development only, so it cannot be used to sign in here. The person who runs this server can set a new password with the command "os user set-password".',
    }),
    // The same password chosen in the forced change this page continues into.
    ...passwordPolicyRefusalMessages(t),
  };
}

/**
 * The refusals of a code sent by text message (better-auth's `phoneNumber()`
 * codes, objectstack#47414), read by the two doors that take one: the sign-in
 * by code and the password reset by code.
 *
 * `OTP_NOT_FOUND` answers a number that was sent no code, and one whose code is
 * already used. The try after the last allowed one answers `TOO_MANY_ATTEMPTS`
 * and drops the code, so only a new code helps.
 */
function phoneCodeRefusalMessages(t: TranslateFn): Record<string, string> {
  return {
    INVALID_OTP: t('auth.login.errors.phoneCodeInvalid', {
      defaultValue: 'That verification code is not correct. Check the code and try again.',
    }),
    OTP_EXPIRED: t('auth.login.errors.phoneCodeExpired', {
      defaultValue: 'This verification code has expired. Get a new code and try again.',
    }),
    OTP_NOT_FOUND: t('auth.login.errors.phoneCodeNotFound', {
      defaultValue: 'There is no verification code in use for this phone number. Get a new code and try again.',
    }),
    TOO_MANY_ATTEMPTS: t('auth.login.errors.phoneCodeTooManyAttempts', {
      defaultValue: 'Too many incorrect codes, so this verification code no longer works. Get a new code and try again.',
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
 * and would be wrong on a reset door.
 *
 * `PASSWORD_TOO_SHORT` / `PASSWORD_TOO_LONG` are the server's length bounds
 * (`auth.password_min_length` / `password_max_length`), which the profile
 * page's password change meets too (objectstack#40296); see
 * `passwordLengthRefusalMessages` for when they name a number. A default
 * password and one that is too simple read `passwordPolicyRefusalMessages`, and a
 * refused texted code reads `phoneCodeRefusalMessages`. Any other code keeps the
 * server's text.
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
    ...phoneCodeRefusalMessages(t),
    ...passwordLengthRefusalMessages(t, rule),
    ...passwordPolicyRefusalMessages(t),
  };
}

/**
 * The refusals that share `PASSWORD_POLICY_VIOLATION`, read by every door that
 * sets a password: a default password (the development seed password) chosen on
 * a server outside development mode (objectstack#43177), and a password with
 * too few kinds of character (objectstack#42983). Each needs its own advice, so
 * the entries are keyed by `CODE:cause` and read with `refusalText` /
 * `refusalSentence` from `@object-ui/auth`. The bare code keeps the server's
 * text, for a cause this table does not know.
 */
export function passwordPolicyRefusalMessages(t: TranslateFn): Record<string, string> {
  return {
    'PASSWORD_POLICY_VIOLATION:dev_seed_password': t('auth.login.errors.defaultPasswordChoice', {
      defaultValue:
        'This is a default password meant for development only, so this system does not accept it. Choose a different password.',
    }),
    'PASSWORD_POLICY_VIOLATION:password_complexity': t('auth.login.errors.passwordTooSimple', {
      defaultValue:
        'This password is too simple. Choose one that mixes uppercase letters, lowercase letters, digits and symbols.',
    }),
  };
}

/**
 * The two password-length refusals, shared by the password doors and the
 * sign-up form (`signUpRefusalMessages`), so one code reads one sentence.
 *
 * `rule` is the password length rule the server serves on its public auth
 * config (`usePasswordLengthRule` from `@object-ui/auth`, objectstack#40443).
 * A bound it serves is named, for the form's own check before submit. A bound
 * it does not serve keeps the sentence that names no number, since a fallback
 * number could contradict a configured one. Read the server's own refusal with
 * no rule: a form that checks the served rule refuses anything outside it, so
 * the server refuses only when its rule moved since the config was read (the
 * client caches it for the signed-in stretch), and the cached number is then
 * the wrong one.
 */
export function passwordLengthRefusalMessages(
  t: TranslateFn,
  rule?: PasswordLengthRule,
): Record<string, string> {
  return {
    PASSWORD_TOO_SHORT: rule?.served
      ? t('auth.passwordRule.tooShort', {
          defaultValue: 'This password is too short. Use at least {{min}} characters.',
          min: rule.min,
        })
      : t('auth.login.errors.passwordTooShort', {
          defaultValue:
            "This password is shorter than this system's minimum length. Choose a longer password, or ask your administrator what the minimum is.",
        }),
    PASSWORD_TOO_LONG: rule?.max !== undefined
      ? t('auth.passwordRule.tooLong', {
          defaultValue: 'This password is too long. Use at most {{max}} characters.',
          max: rule.max,
        })
      : t('auth.login.errors.passwordTooLong', {
          defaultValue: 'This password is longer than this system allows. Choose a shorter password.',
        }),
  };
}

