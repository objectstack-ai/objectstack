// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0151 D6] When an AI service account's accountable owner leaves the
 * account's organization, the account is suspended, so no agent is left
 * running with nobody accountable for it. It stays suspended until an
 * administrator names a new owner (`set-owner`) and resumes it: resume
 * refuses an account whose owner is not a member (`service-account-lifecycle.ts`).
 *
 * Suspension is the ban (`banned`, `ban_cause`, no expiry): key admission
 * refuses every key of a banned owner on its next call, and nothing is
 * revoked, so a resume lets the same keys work again.
 *
 * ## The seam
 *
 * The same two engine hooks the membership-ended session trigger binds
 * (`membership-ended-session.ts`, whose header records the census): an
 * `afterDelete` on `sys_member` (the vendor's remove-member, a direct or bulk
 * delete, the cascade from a `sys_user` delete) and an `afterUpdate` that
 * moves a membership's `organization_id`. Both are AFTER hooks, so a removal
 * the platform refused (the last-admin guard) suspends nothing.
 *
 * Only the owner's leaving the ACCOUNT'S organization counts: an owner who
 * leaves another organization is still accountable here. An account already
 * suspended keeps its own reason; a suspension with an expiry loses the
 * expiry, so it does not lapse while the owner is gone, and a ban whose
 * expiry has passed counts as none.
 *
 * ## Best-effort, and loud about it
 *
 * A failed suspension never turns a successful member removal into an error:
 * the removal already happened. Each failure is logged with what it costs (the
 * account keeps running with an owner who has left), so the operator can stop
 * it by hand.
 *
 * ## The cause, not an English reason (#42235)
 *
 * Each suspension here writes its closed code in `ban_cause` (labelled in every
 * locale on `sys_user`) and no `ban_reason`: the reason column holds only words
 * a person typed. Rows suspended before the code existed carry the English
 * reasons below and no cause, and are read as before.
 *
 * ## The directory deactivates the owner
 *
 * A SCIM deactivation (`active: false`) or delete of a person suspends every
 * AI service account that person is accountable for, in every organization,
 * with {@link SERVICE_ACCOUNT_OWNER_DEACTIVATED_CAUSE}
 * (`suspendAccountsOfDirectoryDeactivatedOwner`, called from the directory's
 * lifecycle callback, `AuthManager#reconcileScimUserLifecycle`). A deactivation
 * keeps the person's memberships, so the owner-left trigger above never fires
 * for it. It is the same writer with its own cause, so a reader tells it apart
 * from the owner leaving. A re-activation lifts the person's ban only, so the
 * accounts stay suspended: an administrator names a new owner, or keeps the
 * re-activated one, and resumes it; resume refuses while the owner is still
 * deactivated (`service-account-lifecycle.ts`). An account already suspended
 * keeps its own reason, and nothing is revoked. A suspension that cannot be
 * written never fails the deprovision: the outcome says so and the caller
 * logs it once, and the next inactive write for the person retries it.
 *
 * ## An administrator bans the owner
 *
 * A platform administrator's ban of a person (`/admin/ban-user`,
 * `admin-ban-endpoints.ts`) suspends every AI service account that person is
 * accountable for, in every organization, with
 * {@link SERVICE_ACCOUNT_OWNER_BANNED_CAUSE} (`suspendAccountsOfBannedOwner`):
 * the same writer, its own cause. An account runs only while its owner's
 * account is active, whichever door disabled the owner. An unban lifts the
 * person's ban only, so the accounts stay suspended, and a timed ban that
 * expires leaves them suspended too: an administrator names a new owner, or
 * keeps the owner once their account is active again, and resumes it (resume
 * refuses while the owner is disabled, `service-account-lifecycle.ts`). An
 * account already suspended keeps its own reason, and nothing is revoked.
 */

import { isUserBanInForce, storedHookRow } from '@objectstack/core';
import { authSystemWriteContext } from './auth-actor-attribution.js';
import { movedMembershipOf } from './moved-membership.js';
import { isAgentAccountRow } from './service-account-identity.js';
import type { UserBanCause } from './user-ban-write.js';

const USER_OBJECT = 'sys_user';
const MEMBER_OBJECT = 'sys_member';
const SYSTEM_CTX = { isSystem: true, positions: [], permissions: [] } as const;

/** The ban cause the owner's leaving records (`sys_user.ban_cause`, #42235). */
export const SERVICE_ACCOUNT_OWNER_LEFT_CAUSE = 'owner_left' satisfies UserBanCause;

/** The ban cause a directory (SCIM) deactivation or delete of the owner records. */
export const SERVICE_ACCOUNT_OWNER_DEACTIVATED_CAUSE = 'owner_deactivated' satisfies UserBanCause;

/** The ban cause a platform administrator's ban of the owner records. */
export const SERVICE_ACCOUNT_OWNER_BANNED_CAUSE = 'owner_banned' satisfies UserBanCause;

/** The cause of a suspension this module writes: the owner's state it names. */
export type OwnerSuspensionCause =
  | typeof SERVICE_ACCOUNT_OWNER_LEFT_CAUSE
  | typeof SERVICE_ACCOUNT_OWNER_DEACTIVATED_CAUSE
  | typeof SERVICE_ACCOUNT_OWNER_BANNED_CAUSE;

/**
 * The English `ban_reason` the owner's leaving stored before the cause existed.
 * Nothing writes it now; rows that carry it are still read as this family's
 * (`isServiceAccountFamilyStop`, `service-account-lifecycle.ts`).
 */
export const SERVICE_ACCOUNT_OWNER_LEFT_REASON = 'Accountable owner left the organization';

/** The English `ban_reason` a directory deactivation of the owner stored before the cause existed. */
export const SERVICE_ACCOUNT_OWNER_DEACTIVATED_REASON = 'Accountable owner deactivated by the directory';

/** The English `ban_reason` an administrator's ban of the owner stored before the cause existed. */
export const SERVICE_ACCOUNT_OWNER_BANNED_REASON = 'Accountable owner banned by an administrator';

type LoggerLike = {
  info?(msg: string, meta?: unknown): void;
  warn(msg: string, meta?: unknown): void;
};

/** The slice of the engine this module uses. */
export interface ServiceAccountOwnerLeavesEngine {
  find(object: string, query: unknown, options?: unknown): Promise<unknown>;
  update(object: string, data: unknown, options?: unknown): Promise<unknown>;
  registerHook(event: string, handler: (ctx: any) => unknown, options?: unknown): void;
  unregisterHooksByPackage?(packageId: string): void;
}

export interface ServiceAccountOwnerLeavesOptions {
  /** Owning package id: used for `unregisterHooksByPackage` on re-bind. */
  packageId: string;
  logger?: LoggerLike;
}

function idOf(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;
}

const isEmptyValue = (v: unknown): boolean => v === undefined || v === null || v === '';

function rowsOf(found: unknown): Record<string, unknown>[] {
  const value = found && typeof found === 'object' && 'value' in (found as object) ? (found as { value: unknown }).value : found;
  return Array.isArray(value) ? (value as Record<string, unknown>[]) : [];
}

/** What one suspension pass over an owner's AI service accounts did. */
export interface OwnedAccountSuspensionOutcome {
  /** The accounts this pass suspended, or whose timed suspension it made last. */
  suspended: string[];
  /** The accounts whose suspension write was refused, with the error it raised. */
  failed: { accountId: string; error: string }[];
  /** The owner's accounts could not be read, so none is known to be suspended. */
  readError?: string;
}

/**
 * The one suspension writer: every AI service account whose accountable owner
 * is `ownerId` and whose ban does not hold gets `cause` as its ban
 * (`banned`, `ban_cause`, no reason, no expiry); one whose timed ban holds
 * keeps its reason and cause and loses its expiry. With `organizationId`, only
 * the accounts that are members of that organization. Never throws.
 */
async function suspendOwnedAccounts(
  engine: ServiceAccountOwnerLeavesEngine,
  ownerId: string,
  scope: { cause: OwnerSuspensionCause; organizationId?: string },
): Promise<OwnedAccountSuspensionOutcome> {
  const outcome: OwnedAccountSuspensionOutcome = { suspended: [], failed: [] };
  try {
    const owned = rowsOf(await engine.find(USER_OBJECT, {
      where: { accountable_user_id: ownerId },
      fields: ['id', 'principal_kind', 'accountable_user_id', 'banned', 'ban_reason', 'ban_cause', 'ban_expires'],
      context: SYSTEM_CTX,
    })).filter(isAgentAccountRow);
    if (owned.length === 0) return outcome;

    const context = await authSystemWriteContext();
    const nowMs = Date.now();
    for (const account of owned) {
      const accountId = idOf(account.id);
      if (!accountId) continue;
      // Judged by whether the ban holds, not by its flag: a timed ban that has
      // lapsed suspends nothing, so the account is suspended now. One still in
      // force keeps its own reason; when it is timed, only its expiry goes, so
      // it lasts as long as the owner's suspension does (the directory's
      // deactivation makes an administrator's timed ban permanent the same way).
      const inForce = isUserBanInForce(account as never, nowMs);
      const timed = inForce && !isEmptyValue(account.ban_expires);
      if (inForce && !timed) continue;
      if (scope.organizationId !== undefined) {
        const inOrganization = rowsOf(await engine.find(MEMBER_OBJECT, {
          where: { user_id: accountId, organization_id: scope.organizationId },
          fields: ['id'],
          limit: 1,
          context: SYSTEM_CTX,
        }));
        if (inOrganization.length === 0) continue;
      }
      try {
        await engine.update(
          USER_OBJECT,
          timed
            ? { id: accountId, ban_expires: null }
            : { id: accountId, banned: true, ban_reason: null, ban_cause: scope.cause, ban_expires: null },
          { context },
        );
        outcome.suspended.push(accountId);
      } catch (e) {
        outcome.failed.push({ accountId, error: (e as Error)?.message ?? String(e) });
      }
    }
  } catch (e) {
    outcome.readError = (e as Error)?.message ?? String(e);
  }
  return outcome;
}

/**
 * `userId` has left `organizationId`: suspend every AI service account that
 * person owns in that organization. Returns the ids it suspended.
 */
export async function suspendAccountsOfDepartedOwner(
  engine: ServiceAccountOwnerLeavesEngine,
  ended: { userId: string; organizationId: string },
  opts: { logger?: LoggerLike } = {},
): Promise<string[]> {
  const { userId, organizationId } = ended;
  let outcome: OwnedAccountSuspensionOutcome;
  try {
    // Still a member there (a second row): nothing ended for the accounts.
    const remaining = rowsOf(await engine.find(MEMBER_OBJECT, {
      where: { user_id: userId, organization_id: organizationId },
      fields: ['id'],
      limit: 1,
      context: SYSTEM_CTX,
    }));
    if (remaining.length > 0) return [];
    outcome = await suspendOwnedAccounts(engine, userId, { cause: SERVICE_ACCOUNT_OWNER_LEFT_CAUSE, organizationId });
  } catch (e) {
    outcome = { suspended: [], failed: [], readError: (e as Error)?.message };
  }
  for (const { accountId, error } of outcome.failed) {
    opts.logger?.warn(
      '[ServiceAccountOwnerLeaves] could not suspend an AI service account whose owner left its organization: '
        + 'it keeps running with nobody accountable. Suspend it by hand.',
      { accountId, ownerId: userId, organizationId, error },
    );
  }
  if (outcome.readError !== undefined) {
    opts.logger?.warn(
      '[ServiceAccountOwnerLeaves] could not read the AI service accounts of an owner who left an organization: '
        + 'any such account keeps running with nobody accountable. Check read access on sys_user / sys_member.',
      { ownerId: userId, organizationId, error: outcome.readError },
    );
  }
  if (outcome.suspended.length > 0) {
    opts.logger?.info?.(
      `[ServiceAccountOwnerLeaves] suspended ${outcome.suspended.length} AI service account(s) whose owner left the organization`,
      { ownerId: userId, organizationId, accountIds: outcome.suspended },
    );
  }
  return outcome.suspended;
}

/**
 * The directory (SCIM) deactivated or deleted `ownerId`: suspend every AI
 * service account that person is accountable for, in every organization, with
 * {@link SERVICE_ACCOUNT_OWNER_DEACTIVATED_CAUSE}. Never throws; the caller
 * logs an outcome that is not complete
 * ({@link directoryDeactivatedOwnerSuspensionIncompleteMessage}).
 */
export function suspendAccountsOfDirectoryDeactivatedOwner(
  engine: ServiceAccountOwnerLeavesEngine,
  ownerId: string,
): Promise<OwnedAccountSuspensionOutcome> {
  return suspendOwnedAccounts(engine, ownerId, { cause: SERVICE_ACCOUNT_OWNER_DEACTIVATED_CAUSE });
}

/**
 * A platform administrator banned `ownerId`: suspend every AI service account
 * that person is accountable for, in every organization, with
 * {@link SERVICE_ACCOUNT_OWNER_BANNED_CAUSE}. Never throws; the ban door
 * answers what it did (`admin-ban-endpoints.ts`).
 */
export function suspendAccountsOfBannedOwner(
  engine: ServiceAccountOwnerLeavesEngine,
  ownerId: string,
): Promise<OwnedAccountSuspensionOutcome> {
  return suspendOwnedAccounts(engine, ownerId, { cause: SERVICE_ACCOUNT_OWNER_BANNED_CAUSE });
}

/** Did the pass suspend every account it found unsuspended? */
export function isOwnedAccountSuspensionComplete(outcome: OwnedAccountSuspensionOutcome): boolean {
  return outcome.readError === undefined && outcome.failed.length === 0;
}

/** The one `error` line for a directory deactivation whose account suspension did not finish. */
export function directoryDeactivatedOwnerSuspensionIncompleteMessage(
  ownerId: string,
  outcome: OwnedAccountSuspensionOutcome,
): string {
  const what = outcome.readError !== undefined
    ? 'the AI service accounts they are accountable for could not be read'
    : `${outcome.failed.length} AI service account(s) they are accountable for could not be suspended `
      + `(${outcome.suspended.length} were)`;
  return `[auth] AI service account suspension INCOMPLETE — the directory deactivated user '${ownerId}', but ${what}. `
    + 'The deprovision succeeded and the user is disabled, but such an account keeps running with nobody '
    + 'accountable for it. Remedy: suspend each AI service account whose accountable_user_id is this user '
    + '(POST /api/v1/auth/service-account/suspend); the next SCIM write that leaves the user inactive retries it.';
}

/**
 * Bind the trigger: `afterDelete` and an organization-moving `afterUpdate` on
 * `sys_member`. Idempotent per package, like the sibling triggers.
 */
export function registerServiceAccountOwnerLeavesTrigger(
  engine: ServiceAccountOwnerLeavesEngine,
  opts: ServiceAccountOwnerLeavesOptions,
): void {
  const { packageId, logger } = opts;

  const onDelete = async (ctx: any): Promise<void> => {
    if (ctx?.object !== MEMBER_OBJECT) return;
    // The membership as the engine read it before the delete, whatever a hook did to `ctx.previous`.
    const previous = storedHookRow(ctx).previous as Record<string, unknown> | null | undefined;
    const userId = idOf(previous?.user_id);
    const organizationId = idOf(previous?.organization_id);
    if (!userId || !organizationId) return;
    await suspendAccountsOfDepartedOwner(engine, { userId, organizationId }, { logger });
  };

  const onUpdate = async (ctx: any): Promise<void> => {
    if (ctx?.object !== MEMBER_OBJECT) return;
    const moved = movedMembershipOf(ctx);
    if (!moved?.before || moved.before === moved.after || !moved.userId) return;
    await suspendAccountsOfDepartedOwner(engine, { userId: moved.userId, organizationId: moved.before }, { logger });
  };

  if (typeof engine.unregisterHooksByPackage === 'function') {
    try {
      engine.unregisterHooksByPackage(packageId);
    } catch {
      /* first bind: nothing registered yet */
    }
  }
  engine.registerHook('afterDelete', onDelete, { object: MEMBER_OBJECT, packageId });
  engine.registerHook('afterUpdate', onUpdate, { object: MEMBER_OBJECT, packageId });
}
