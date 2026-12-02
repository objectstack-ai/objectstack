// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The `sys_verification` identifiers better-auth's phone-number plugin keys
 * its texted codes under — the one place this package spells them.
 *
 * Read out of the installed better-auth 1.7.29,
 * `dist/plugins/phone-number/routes.mjs` (`phoneNumberOTPIdentifier` and
 * `phoneNumberResetIdentifier`). Up to 1.7.12 the sign-in code was keyed by
 * the bare phone number and the reset code by `PHONE-request-password-reset`;
 * 1.7.29 namespaces both. A reader that still used the old keys found no row
 * at all, so every check built on reading the code (who a reset names, ending
 * a code issued before a credential change) went silent or failed. Every
 * reader in this package goes through these two functions, so the next
 * vendor rename is one edit here and every pin that reads a texted code
 * reddens together.
 */

/** The row of the code `POST /phone-number/send-otp` texts (sign-in and verify). */
export function phoneSignInCodeIdentifier(phoneNumber: string): string {
  return `phone-number-otp-${phoneNumber}`;
}

/** The row of the code `POST /phone-number/request-password-reset` texts. */
export function phoneResetCodeIdentifier(phoneNumber: string): string {
  return `phone-number-reset-${phoneNumber}`;
}
