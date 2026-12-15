// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A reset link whose row the store refuses as a duplicate answers the uniform
 * reset answer, not an empty 500.
 *
 * ## The defect (#32645)
 *
 * `POST /request-password-reset` writes one `sys_verification` row per link:
 * identifier `reset-password:TOKEN`, value the user's id. A store that still
 * carries a unique index on `value` — a database created before #11701 that
 * schema sync never dropped it from — refuses the second live link of one
 * user. The engine throws `DuplicateRecordError` (`DUPLICATE_RECORD`, 409),
 * which `rethrowAsBetterAuthError` does not map, so better-auth's router
 * answered it as a 500 with an empty body and the forgot-password page showed
 * the client fallback "Auth request failed with status 500".
 *
 * ## The answer
 *
 * Only that write is affected. Its duplicate refusal is read as a veto: the
 * adapter returns `null`, and better-auth 1.7.x's reset handler answers a
 * veto (`createVerificationValue` → falsy) with the same uniform body it
 * gives a sent link and an unknown address (`status: true` + "If this email
 * exists…"). No mail goes out for the refused request; the link the earlier
 * request sent still works.
 *
 * ⛔ Not a generic 409. A conflict status on this door would answer a real
 * account differently from an unknown address — an account-existence oracle
 * the uniform answer exists to close. Every other write keeps the refusal it
 * had.
 *
 * ## What this seam does not cover, and why it need not
 *
 * - **A better-auth `secondaryStorage`** with `verification.storeInDatabase`,
 *   reachable only through a host-built `authInstance` (the host session store
 *   option is retired, `host-session-cache-retired.ts`): better-auth still writes the cache copy
 *   of a vetoed row and treats it as created, so the request mails a link
 *   that lives in the cache only. The answer is the same uniform `200`, so the
 *   door still says nothing about the account; only the row is missing.
 * - **The phone reset door** (`/phone-number/request-password-reset`) writes
 *   `phone-number-reset-PHONE` rows whose `value` is a random code, deletes
 *   the phone's earlier row first, and writes for unknown numbers too — so a
 *   repeat does not collide on `value`, and a concurrent pair colliding on the
 *   row's derived id is already recovered by better-auth's
 *   `createOrFindVerification` (it reads the driver error the engine keeps as
 *   `cause`). Its identifier does not carry `reset-password:`, so this seam
 *   leaves it untouched.
 */

import { SystemObjectName } from '@objectstack/spec/system';
import { isUniqueViolationError } from '@objectstack/types';
import { RESET_LINK_IDENTIFIER_PREFIX } from './credential-change-ends-reset-tokens.js';

/** The engine's code for a unique refusal (`@objectstack/objectql` `DuplicateRecordError`). */
const DUPLICATE_RECORD_CODE = 'DUPLICATE_RECORD';

/** True for the row of an emailed reset link (identifier `reset-password:TOKEN`). */
export function isResetLinkRow(objectName: string, row: unknown): boolean {
  if (objectName !== SystemObjectName.VERIFICATION || !row || typeof row !== 'object') return false;
  const identifier = (row as { identifier?: unknown }).identifier;
  return typeof identifier === 'string' && identifier.startsWith(RESET_LINK_IDENTIFIER_PREFIX);
}

/** True for the engine's duplicate refusal, or a raw driver unique violation. */
export function isDuplicateRefusal(err: unknown): boolean {
  if (err && typeof err === 'object' && (err as { code?: unknown }).code === DUPLICATE_RECORD_CODE) return true;
  return isUniqueViolationError(err);
}

/**
 * Run `insert` for `row`. When `row` is a reset link's and the store refuses
 * it as a duplicate, answer `null` (better-auth's veto) instead of throwing;
 * any other row or refusal throws as before.
 */
export async function insertOrVetoResetLink<R>(
  objectName: string,
  row: unknown,
  insert: () => Promise<R>,
): Promise<R | null> {
  try {
    return await insert();
  } catch (err) {
    if (!isResetLinkRow(objectName, row) || !isDuplicateRefusal(err)) throw err;
    console.warn(
      '[auth] a password-reset link was not issued: the verification store refused its row as a duplicate. '
      + 'The request answers the uniform reset answer and no mail is sent. A unique index on '
      + `${SystemObjectName.VERIFICATION}.value left by an older schema is the usual cause: the platform declares no index there, so drop it.`,
    );
    return null;
  }
}
