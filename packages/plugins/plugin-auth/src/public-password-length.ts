// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The password length range `GET /auth/config` serves as
 * `emailPassword.minPasswordLength` / `maxPasswordLength`, so the console
 * password forms (sign-up, set, reset, setup, profile) state the rule before
 * submit and refuse a password the server would refuse.
 *
 * The served range is the one better-auth enforces: its `$context.password.config`
 * resolves `emailAndPassword.minPasswordLength || 8` and
 * `emailAndPassword.maxPasswordLength || 128` (`create-context`), and the
 * ADR-0069 `auth.password_min_length` / `password_max_length` settings land in
 * those two fields (`auth-settings-declared.ts`). This reads the same two fields
 * with the same fallbacks, so the advertised rule cannot disagree with the
 * wired one; `public-password-length.test.ts` pins it against `$context`.
 */

/** better-auth's own minimum when `emailAndPassword.minPasswordLength` is unset. */
export const LIBRARY_MIN_PASSWORD_LENGTH = 8;
/** better-auth's own maximum when `emailAndPassword.maxPasswordLength` is unset. */
export const LIBRARY_MAX_PASSWORD_LENGTH = 128;

/** The `emailAndPassword` fields the range is read from. */
export interface PasswordLengthSource {
  minPasswordLength?: number;
  maxPasswordLength?: number;
}

/** The range as served under `emailPassword`. */
export interface PublicPasswordLength {
  minPasswordLength: number;
  maxPasswordLength: number;
}

/**
 * The range the server enforces for this `emailAndPassword` config. `||`, not
 * `??`, on purpose: better-auth reads an unset and a `0` the same way.
 */
export function publicPasswordLength(source: PasswordLengthSource | undefined): PublicPasswordLength {
  return {
    minPasswordLength: source?.minPasswordLength || LIBRARY_MIN_PASSWORD_LENGTH,
    maxPasswordLength: source?.maxPasswordLength || LIBRARY_MAX_PASSWORD_LENGTH,
  };
}
