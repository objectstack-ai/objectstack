/**
 * The identity import's own row codes (`POST /auth/admin/import-users`), read
 * as localized sentences.
 *
 * The identity door answers a refused row with a structured `code` and an
 * English `error`. The generic import's codes are lower-case and field-scoped
 * (`invalid_email` on `email`); these are upper-case and name no field. Each
 * is read here off its code, never off the English sentence, and the codes
 * that refuse one identity column name that column, so the wizard labels the
 * row error and treats it as the same fault as its own cell check.
 */

type Translate = (key: string, vars?: Record<string, unknown>) => string;

/** The identity column a code refuses, for codes that refuse exactly one. */
const IDENTITY_CODE_FIELD: Readonly<Record<string, string>> = {
  INVALID_EMAIL: 'email',
  INVALID_PHONE: 'phone_number',
};

/** Code → `grid.import.*` key of its sentence. */
const IDENTITY_CODE_KEY: Readonly<Record<string, string>> = {
  INVALID_EMAIL: 'grid.import.invalidEmail',
  INVALID_PHONE: 'grid.import.invalidPhone',
  NO_IDENTITY: 'grid.import.identityMissing',
  PHONE_NOT_ENABLED: 'grid.import.phoneNotEnabled',
  INVITE_REQUIRES_EMAIL: 'grid.import.inviteNeedsEmail',
  EMAIL_SERVICE_REQUIRED: 'grid.import.inviteNeedsMailService',
  USER_ALREADY_EXISTS: 'grid.import.userExists',
};

/**
 * The field a row result refuses: its own `field`, else the identity column
 * its code names. `undefined` when it names neither.
 */
export function rowResultField(result: { field?: string; code?: string }): string | undefined {
  if (result.field) return result.field;
  return result.code ? IDENTITY_CODE_FIELD[result.code] : undefined;
}

/** The localized sentence of an identity row code, or `undefined` for any other code. */
export function identityRowErrorMessage(code: string | undefined, t: Translate): string | undefined {
  const key = code ? IDENTITY_CODE_KEY[code] : undefined;
  return key ? t(key) : undefined;
}
