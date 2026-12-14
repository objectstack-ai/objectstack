// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Ending a user's sessions also ends the sessions they opened as other users.
 *
 * ## The rule
 *
 * A session an administrator opens as another account reads as that account
 * and acts for the administrator: its row carries the target's `user_id` and
 * the opener's id in the second column {@link endSessionsActingFor} walks
 * (`forced-reset-revocation.ts`). better-auth's own session sweeps key on
 * `user_id` alone (`internalAdapter.deleteUserSessions` and the sweep inside
 * `internalAdapter.deleteUser`), so a door that ends every session an account
 * holds left every session that account had opened as someone else running.
 *
 * Every door listed in {@link OPENED_AS_DOOR_REASON} therefore ends both sets:
 * the vendor's sweep ends the account's own sessions, as it always has, and
 * the shared arm ends the ones it opened as others, recording the reason
 * listed for the door. The doors are the ones whose purpose is to end the
 * account's access: deleting it, banning it, resetting or changing its
 * password with the other sessions ended, and ending all its sessions.
 *
 * ## Where it runs
 *
 * - **A vendor sweep under a listed door** (`objectql-adapter.ts`,
 *   `deleteMany`): a `sys_session` delete keyed on one `user_id` alone, inside
 *   an endpoint whose declared path is listed, calls
 *   {@link endOpenedAsOnUserSessionSweep} before the vendor's rows go. The
 *   path is read the way the tombstone seam reads it
 *   (`session-tombstone.ts`, {@link currentAuthEndpointPath}).
 * - **A door with no endpoint path**, or one whose vendor code ends the
 *   sessions one token at a time, calls {@link endSessionsOpenedAsBy}
 *   itself: the platform ban mount (`admin-ban-endpoints.ts`), the directory's
 *   deactivation (`AuthManager#reconcileScimUserLifecycle`), and
 *   `/revoke-other-sessions` (`auth-manager-after-hook.ts`).
 *
 * A sweep path that is neither a door nor in
 * {@link OPENED_AS_SWEEP_EXCLUSIONS} is caught by the pin
 * (`user-session-sweep-ends-opened-as.test.ts`), which reads every user-keyed
 * sweep call site in the installed vendor code and every path that reaches it.
 *
 * ## How it fails
 *
 * Closed. When the arm's read does not finish or a write is refused, the
 * sweep throws, so the door answers an error rather than a success that left
 * a session running; the door is retried. The arm itself never throws.
 *
 * ## What it records
 *
 * The values are the published `revoke_reason` vocabulary
 * (`sys_session.revoke_reason`), chosen as the tombstone ledger chooses them:
 * by who ended the session. A door in that ledger records its own value; an
 * administrator's door records `admin`; a door the account's owner ran records
 * `user_revoked`.
 */

import { SystemObjectName } from '@objectstack/spec/system';
import { endSessionsActingFor, type EndedSessions } from './forced-reset-revocation.js';
import { currentAuthEndpointPath } from './session-tombstone.js';

/** The `revoke_reason` values a door here records. */
export type OpenedAsRevokeReason = 'admin' | 'user_revoked' | 'password_reset';

/**
 * Endpoint path → the `revoke_reason` each session the account opened as
 * another account records when that door sweeps the account's sessions.
 * Paths are better-auth's declared endpoint paths, without the base path.
 */
export const OPENED_AS_DOOR_REASON: Readonly<Record<string, OpenedAsRevokeReason>> = {
  // Ending every session the account holds.
  '/revoke-sessions': 'user_revoked',
  '/admin/revoke-user-sessions': 'admin',
  // Changing the password with the other sessions ended.
  '/change-password': 'user_revoked',
  // Setting a password from a reset token or code, and the one-step
  // invitation acceptance, which replaces the password the same way.
  '/reset-password': 'password_reset',
  '/phone-number/reset-password': 'password_reset',
  '/email-otp/reset-password': 'password_reset',
  '/organization/accept-invitation-one-step': 'password_reset',
  // Proving control of the mailbox of an account that had not proven it,
  // which ends every way in the account held before the proof.
  '/magic-link/verify': 'user_revoked',
  '/sign-in/email-otp': 'user_revoked',
  // Banning the account.
  '/admin/ban-user': 'admin',
  '/admin/update-user': 'admin',
  // Deleting the account.
  '/admin/remove-user': 'admin',
  '/delete-user': 'user_revoked',
  '/delete-user/callback': 'user_revoked',
};

/**
 * Vendor sweeps of an account's sessions by `user_id` that are not doors
 * here, each with the reason: an endpoint path, or `helper:NAME` for a vendor
 * function no endpoint path reaches. A sweep under one of them ends only what
 * the vendor ends.
 */
export const OPENED_AS_SWEEP_EXCLUSIONS: Readonly<Record<string, string>> = {
  '/delete-anonymous-user':
    'every sweep of the anonymous plugin: the platform does not mount it, and an anonymous account holds no '
    + 'administrator standing to open a session as another account',
  'helper:createSCIMIdentityCoordinator':
    'the directory deactivation ends them itself (AuthManager#reconcileScimUserLifecycle), before the vendor sweep',
  'helper:createDeleteUser': "the vendor's test helper; no endpoint reaches it",
};

/** The engine surface the arm reads and writes through. */
export type OpenedAsEngine = Parameters<typeof endSessionsActingFor>[0];

/**
 * The one account a `sys_session` delete sweeps, when its filter is a single
 * equality on `userId` and nothing else; `undefined` for any other delete.
 */
export function userIdOfSessionSweep(
  objectName: string,
  where: ReadonlyArray<{ field?: unknown; value?: unknown; operator?: unknown }> | undefined,
): string | undefined {
  if (objectName !== SystemObjectName.SESSION || !where || where.length !== 1) return undefined;
  const [clause] = where;
  if (clause.field !== 'userId' && clause.field !== 'user_id') return undefined;
  if (clause.operator !== undefined && clause.operator !== 'eq') return undefined;
  return typeof clause.value === 'string' && clause.value !== '' ? clause.value : undefined;
}

/**
 * End every live session `userId` opened as another account, recording
 * `reason`. Throws when the arm's read did not finish or a write was refused,
 * naming the account and what is left.
 */
export async function endSessionsOpenedAsBy(
  engine: OpenedAsEngine,
  userId: string,
  reason: OpenedAsRevokeReason,
): Promise<EndedSessions> {
  const outcome = await endSessionsActingFor(engine, userId, { reason, openedAsOnly: true });
  if (!outcome.read || outcome.failed > 0) {
    throw new Error(
      `[AuthPlugin] the sessions account ${userId} opened as other accounts were not all ended `
        + `(${outcome.ended} ended, ${outcome.failed} refused, read ${outcome.read ? 'finished' : 'did not finish'}). `
        + 'Remedy: fix the database access, then run the same action again.',
    );
  }
  return outcome;
}

/**
 * The adapter's half: on a `sys_session` delete that sweeps one account by
 * `user_id` inside a listed door, end the sessions that account opened as
 * others. Any other delete, a delete outside an endpoint, and a path not
 * listed are left alone.
 */
export async function endOpenedAsOnUserSessionSweep(
  engine: OpenedAsEngine,
  objectName: string,
  where: ReadonlyArray<{ field?: unknown; value?: unknown; operator?: unknown }> | undefined,
): Promise<void> {
  const userId = userIdOfSessionSweep(objectName, where);
  if (!userId) return;
  const path = await currentAuthEndpointPath();
  const reason = path ? OPENED_AS_DOOR_REASON[path] : undefined;
  if (!reason) return;
  await endSessionsOpenedAsBy(engine, userId, reason);
}

/**
 * The directory deactivation's half (`AuthManager#reconcileScimUserLifecycle`):
 * end the sessions the deactivated account opened as others, recording
 * `admin`. It never fails the deprovision, as the deactivation's other arms
 * do not: what is left is logged at `error` with the remedy, and the next
 * inactive write runs it again.
 */
export async function endOpenedAsAtDirectoryDeactivation(
  engine: OpenedAsEngine,
  userId: string,
  logger?: { error?: (msg: string, error?: Error, meta?: Record<string, any>) => void; warn: (msg: string, meta?: Record<string, any>) => void },
): Promise<void> {
  try {
    await endSessionsOpenedAsBy(engine, userId, 'admin');
  } catch (e) {
    const message = `${(e as Error).message} The directory deactivation itself landed; the next inactive write from the directory runs it again.`;
    const meta = { object: SystemObjectName.SESSION, userId };
    if (typeof logger?.error === 'function') logger.error(message, undefined, meta);
    else if (logger) logger.warn(message, meta);
    else console.error(message, meta);
  }
}
