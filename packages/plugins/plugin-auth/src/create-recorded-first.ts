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
 * `sys_team` is unique by name inside its organization, and better-auth never
 * looks for a team of that name, on a create or on a rename: it has the code
 * (`TEAM_ALREADY_EXISTS`) and no door that answers it. The store's refusal is
 * the only check, so both writes read it as that verdict
 * ({@link teamWriteUnlessNameTaken}), sent together or a day apart.
 *
 * `POST /organization/add-member` also takes turns per user
 * ({@link addMemberInTurn}). The adapter adopts a membership it finds right
 * before the insert (`adopt-membership.ts`), so a later request that arrived
 * after the first row was stored adopted it and was answered as if it had
 * added the member. In turn, the vendor's own check answers it.
 *
 * ⛔ A duplicate `sys_user` is NOT read as a verdict at the adapter: public
 * sign-up inserts through it too, and "this address has an account" is an
 * answer that door withholds. {@link duplicateVerdict} serves the
 * administrator doors, which already say it.
 *
 * What taking turns does not carry: two servers on one database each order
 * their own requests only (`per-key-serial.ts`). Two invitations sent through
 * two servers at one moment can still both be written, and a member added
 * through two at one moment is one row that both may say they added.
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

/**
 * better-auth's code with a sentence of ours: no vendor door sends its own
 * ("Team already exists"), which does not say that the name is the trouble.
 */
export const TEAM_NAME_TAKEN: VendorVerdict = {
  status: 400,
  code: 'TEAM_ALREADY_EXISTS',
  message: 'This organization already has a team with this name. Use a different name.',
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

/**
 * Did the store refuse the organization's own row for its slug? A hook on the
 * insert can be refused a duplicate of another row, with the organization
 * stored: that one names its own table and is not this verdict. MySQL names no
 * column, and the slug is the unique value a create sends.
 */
function isTakenSlug(error: unknown): boolean {
  if (!isDuplicateRefusal(error)) return false;
  const { object, field } = error as { object?: unknown; field?: unknown };
  return object === SystemObjectName.ORGANIZATION && (field === undefined || field === 'slug');
}

/**
 * Run one add-member call for `userId` after every earlier one for that user.
 * Keyed by the user alone: a call that names no organization has the vendor
 * take the caller's active one, so the pair is not known here.
 */
export function addMemberInTurn<R>(userId: string, add: () => Promise<R>): Promise<R> {
  return serializePerKey(`add-member:${userId}`, add);
}

/** The reads this module makes; the auth adapter's data engine. */
export interface RecordedFirstReader {
  find(object: string, query: { where: Record<string, unknown>; fields: string[] }): Promise<unknown>;
}

/**
 * Did the store refuse this team for its name? The unique key is the name and
 * the organization, and the refusal names the part a person typed: `name`.
 * MySQL names no column, so there the team that holds the name is looked for:
 * a duplicate on another unique value of the row is not this verdict.
 */
async function isTakenTeamName(engine: RecordedFirstReader, row: Record<string, unknown>, error: unknown): Promise<boolean> {
  if (!isDuplicateRefusal(error)) return false;
  const { object, field } = error as { object?: unknown; field?: unknown };
  if (object !== SystemObjectName.TEAM) return false;
  if (field !== undefined) return field === 'name';
  const { id, name, organization_id: organizationId } = row;
  if (typeof name !== 'string' || typeof organizationId !== 'string') return false;
  const holders = await engine.find(SystemObjectName.TEAM, { where: { name, organization_id: organizationId }, fields: ['id'] });
  return Array.isArray(holders) && holders.some((holder) => holder?.id !== id);
}

/**
 * Run `write` for one of the adapter's rows, and answer {@link TEAM_NAME_TAKEN}
 * when it is a team and its organization already has one of that name. `row` is
 * the row as it would be stored. Any other row, and any other failure, passes
 * through untouched.
 */
export async function teamWriteUnlessNameTaken<R>(
  engine: RecordedFirstReader,
  objectName: string,
  row: Record<string, unknown>,
  write: () => Promise<R>,
): Promise<R> {
  if (objectName !== SystemObjectName.TEAM) return write();
  try {
    return await write();
  } catch (err) {
    if (!await isTakenTeamName(engine, row, err)) throw err;
    return refuse(TEAM_NAME_TAKEN, err);
  }
}

/**
 * Run `insert` for one of the adapter's rows, and answer the vendor's own
 * refusal when an organization with that slug, or a pending invitation for
 * that person, was recorded since the vendor looked. A team whose name is
 * taken is refused as well ({@link teamWriteUnlessNameTaken}). Any other row,
 * and any other failure, passes through untouched.
 */
export async function insertUnlessRecorded<R>(
  engine: RecordedFirstReader,
  objectName: string,
  row: Record<string, unknown>,
  insert: () => Promise<R>,
): Promise<R> {
  if (objectName === SystemObjectName.ORGANIZATION) {
    try {
      return await insert();
    } catch (err) {
      if (!isTakenSlug(err)) throw err;
      return refuse(ORGANIZATION_EXISTS, err);
    }
  }
  if (objectName === SystemObjectName.TEAM) return teamWriteUnlessNameTaken(engine, objectName, row, insert);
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
