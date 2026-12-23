// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A create that lost to one sent at the same moment is answered what it would
 * have been answered a moment later (#42847).
 *
 * better-auth checks "does one exist already?" and inserts afterwards. Creates
 * that arrive together all pass the check. What stops the later ones depends
 * on the table:
 *
 *  - `sys_organization`, `sys_user` and `sys_member` declare a unique index.
 *    The store refuses the row, and that refusal is not a better-auth verdict:
 *    `POST /organization/create` answered an empty 500, and the administrator
 *    doors answered `409 INTERNAL_ERROR`. Here it is read as the verdict of
 *    the check it slipped past.
 *  - `sys_invitation` declares none, so every row was written and every mail
 *    was sent. Here the pending invitation is looked for again, right before
 *    the insert, one insert at a time per person and organization.
 *
 * ⛔ A duplicate `sys_user` is NOT read as a verdict at the adapter: public
 * sign-up inserts through it too, and "this address has an account" is an
 * answer that door withholds. {@link duplicateVerdict} serves the
 * administrator doors, which already say it.
 *
 * What the invitation half does not carry: two servers on one database each
 * order their own inserts only (`per-key-serial.ts`), so two invitations sent
 * through two servers at one moment can still both be written.
 */

import { SystemObjectName } from '@objectstack/spec/system';
import { isBeforeExpiry } from './invitation-link-action.js';
import { serializePerKey } from './per-key-serial.js';
import { isDuplicateRefusal } from './reset-request-duplicate-refusal.js';

/** A better-auth verdict: its own code, message and status. */
export interface VendorVerdict {
  readonly status: 400;
  readonly code: string;
  readonly message: string;
}

const ORGANIZATION_EXISTS: VendorVerdict = {
  status: 400,
  code: 'ORGANIZATION_ALREADY_EXISTS',
  message: 'Organization already exists',
};
const ALREADY_INVITED: VendorVerdict = {
  status: 400,
  code: 'USER_IS_ALREADY_INVITED_TO_THIS_ORGANIZATION',
  message: 'User is already invited to this organization',
};
const ALREADY_A_MEMBER: VendorVerdict = {
  status: 400,
  code: 'USER_IS_ALREADY_A_MEMBER_OF_THIS_ORGANIZATION',
  message: 'User is already a member of this organization',
};
const USER_EXISTS: VendorVerdict = {
  status: 400,
  code: 'USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL',
  message: 'User already exists. Use another email.',
};

/** Every verdict restated here, for the test that holds each equal to better-auth's own entry. */
export const RESTATED_VENDOR_VERDICTS: readonly VendorVerdict[] = [
  ORGANIZATION_EXISTS, ALREADY_INVITED, ALREADY_A_MEMBER, USER_EXISTS,
];

/**
 * The verdict an administrator door owes for a refused duplicate: the pair a
 * membership is unique on, or a user's email. `undefined` for anything else.
 * MySQL names no column (`uniqueViolationColumn`); these doors insert a user
 * with one unique value, the email, and store a phone number afterwards, so an
 * unnamed one is the email. A duplicate on a named other column is not.
 */
export function duplicateVerdict(error: unknown): VendorVerdict | undefined {
  if (!isDuplicateRefusal(error)) return undefined;
  const { object, field } = error as { object?: unknown; field?: unknown };
  if (object === SystemObjectName.MEMBER) return ALREADY_A_MEMBER;
  if (object === SystemObjectName.USER && (field === undefined || field === 'email')) return USER_EXISTS;
  return undefined;
}

async function refuse(verdict: VendorVerdict, cause?: unknown): Promise<never> {
  const { APIError } = await import('better-auth/api');
  const refusal = new APIError('BAD_REQUEST', { code: verdict.code, message: verdict.message });
  if (cause !== undefined) (refusal as { cause?: unknown }).cause = cause;
  throw refusal;
}

/** The read {@link insertUnlessRecorded} makes; the auth adapter's data engine. */
export interface PendingInvitationReader {
  find(object: string, query: { where: Record<string, unknown>; fields: string[] }): Promise<unknown>;
}

/**
 * Run `insert` for one of the adapter's rows, and answer the vendor's own
 * refusal when an organization with that slug, or a pending invitation for
 * that person, was recorded since the vendor looked. Any other row, and any
 * other failure, passes through untouched.
 */
export async function insertUnlessRecorded<R>(
  engine: PendingInvitationReader,
  objectName: string,
  row: Record<string, unknown>,
  insert: () => Promise<R>,
): Promise<R> {
  if (objectName === SystemObjectName.ORGANIZATION) {
    try {
      return await insert();
    } catch (err) {
      if (!isDuplicateRefusal(err)) throw err;
      return refuse(ORGANIZATION_EXISTS, err);
    }
  }
  const { email, organization_id: organizationId, status } = row;
  if (objectName !== SystemObjectName.INVITATION || status !== 'pending'
    || typeof email !== 'string' || typeof organizationId !== 'string') {
    return insert();
  }
  return serializePerKey(`invitation:${JSON.stringify([organizationId, email])}`, async () => {
    const pending = await engine.find(objectName, {
      where: { email, organization_id: organizationId, status: 'pending' },
      fields: ['id', 'expires_at'],
    });
    if (Array.isArray(pending) && pending.some((p) => isBeforeExpiry(p?.expires_at))) return refuse(ALREADY_INVITED);
    return insert();
  });
}
