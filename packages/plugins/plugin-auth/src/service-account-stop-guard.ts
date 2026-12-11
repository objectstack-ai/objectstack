// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0151 D6] An AI service account's stop, held at its own row.
 *
 * An AI service account runs only while its accountable owner's account is
 * active, and its stop (the ban columns: `banned`, `ban_reason`,
 * `ban_expires`) is lifted through one door only:
 * `POST /api/v1/auth/service-account/resume`, which checks the account's
 * organization and its accountable owner (`service-account-lifecycle.ts`).
 * Every other writer of `sys_user` reaches the same columns, the vendor's
 * `admin/update-user` included, so the rule is judged where every writer
 * meets: the `sys_user` `beforeUpdate` row guard
 * (`registerServiceAccountRowGuard`, `service-account-identity.ts`), which
 * calls {@link judgeServiceAccountStopWrite} for an AI service account's row.
 *
 * ## What is refused, outside the resume door
 *
 *  1. **Lifting the stop.** A write of `banned` as anything but on, on an
 *     account whose ban flag is set.
 *  2. **Giving it an expiry.** A write of a non-empty `ban_expires`: a stop
 *     that lapses would admit the account's keys while its owner may still be
 *     disabled.
 *  3. **Relabelling a stop in force.** A write of a different `ban_reason` on
 *     an account whose ban holds: the reason decides who may resume it (a
 *     platform administrator's stop only a platform administrator lifts), so
 *     relabelling it would hand the lift to someone else.
 *
 * What stays open: stopping a running account (or one whose ban has lapsed),
 * with any reason and no expiry, and clearing the expiry of a stop in force,
 * which makes it last (`service-account-owner-leaves.ts` does exactly that
 * when the owner is disabled).
 *
 * The refusal is `403 PERMISSION_DENIED`, the engine-policy shape both
 * transports already map (the auth adapter's `rethrowAsBetterAuthError`, the
 * REST data layer's `mapDataError`), naming the resume door.
 *
 * ## The resume door's scope
 *
 * Resume writes the lift inside {@link runAsServiceAccountResume}, a scope
 * bound to the one account it judged. The guard admits a lift only inside a
 * scope naming that row, so no other writer, and no other account in the
 * same request, borrows it.
 *
 * Judged on the by-id path, where the engine binds the stored row as
 * `previous`; a multi-row system update binds none, and the row guard judges
 * nothing there, as it judges the kind and the owner.
 */

import { AsyncLocalStorage } from 'node:async_hooks';
import { isUserBanInForce } from '@objectstack/core';

/** The `sys_user` ban columns, in both spellings a writer may hand the engine. */
const BANNED = ['banned'] as const;
const BAN_REASON = ['ban_reason', 'banReason'] as const;
const BAN_EXPIRES = ['ban_expires', 'banExpires'] as const;

/** Every spelling of a ban column; a write that names none of them is not judged here. */
export const SERVICE_ACCOUNT_STOP_FIELDS: readonly string[] = Object.freeze([...BANNED, ...BAN_REASON, ...BAN_EXPIRES]);

const resumeScope = new AsyncLocalStorage<{ accountId: string }>();

/**
 * Run `work` as the resume door's lift of `accountId`'s stop. Only the resume
 * door calls this, after it has judged the account's organization and owner.
 */
export function runAsServiceAccountResume<T>(accountId: string, work: () => Promise<T>): Promise<T> {
  return resumeScope.run({ accountId }, work);
}

const has = (data: Record<string, unknown>, key: string): boolean =>
  Object.prototype.hasOwnProperty.call(data, key);

/** The first spelling of a column the write names, as `[present, value]`. */
function written(data: Record<string, unknown>, keys: readonly string[]): [boolean, unknown] {
  for (const key of keys) if (has(data, key)) return [true, data[key]];
  return [false, undefined];
}

const isEmpty = (v: unknown): boolean => v === undefined || v === null || v === '';
const isOnFlag = (v: unknown): boolean => v === true || v === 1 || v === '1' || v === 'true';

const RESUME_DOOR = 'POST /api/v1/auth/service-account/resume';

function refuse(message: string): Error {
  const err = new Error(message) as Error & { code?: string; status?: number; object?: string };
  err.code = 'PERMISSION_DENIED';
  err.status = 403;
  err.object = 'sys_user';
  return err;
}

/**
 * Judge a write of the ban columns on an AI service account's stored row
 * (`previous`). Throws the refusal; returns when the write may land. The
 * caller has already decided the row is an AI service account.
 */
export function judgeServiceAccountStopWrite(
  data: Record<string, unknown>,
  previous: Record<string, unknown>,
  nowMs: number = Date.now(),
): void {
  if (!SERVICE_ACCOUNT_STOP_FIELDS.some((key) => has(data, key))) return;
  const accountId = typeof previous.id === 'string' ? previous.id : undefined;
  if (accountId !== undefined && resumeScope.getStore()?.accountId === accountId) return;

  const [bannedNamed, banned] = written(data, BANNED);
  if (bannedNamed && !isOnFlag(banned) && isOnFlag(previous.banned)) {
    throw refuse(
      'This user is an AI service account, and its suspension is lifted only through the door that checks its '
        + `accountable owner: ${RESUME_DOOR}. Nothing was changed.`,
    );
  }
  const [expiresNamed, expires] = written(data, BAN_EXPIRES);
  if (expiresNamed && !isEmpty(expires)) {
    throw refuse(
      'This user is an AI service account, and its suspension has no expiry: it lasts until it is resumed through '
        + `${RESUME_DOOR}. Nothing was changed.`,
    );
  }
  const [reasonNamed, reason] = written(data, BAN_REASON);
  if (reasonNamed && isUserBanInForce(previous as never, nowMs) && (reason ?? null) !== (previous.ban_reason ?? null)) {
    throw refuse(
      'This user is an AI service account that is already suspended, and its suspension keeps its own reason. It is '
        + `lifted only through ${RESUME_DOOR}. Nothing was changed.`,
    );
  }
}
