// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0151 D6] An AI service account's stop, held at its own row.
 *
 * An AI service account runs only while its accountable owner's account is
 * active, and its stop (the ban columns: `banned`, `ban_reason`,
 * `ban_expires`) is lifted through one door only:
 * `POST /api/v1/auth/service-account/resume`, which checks the account's
 * organization and its accountable owner (`service-account-lifecycle.ts`).
 * Every writer of `sys_user` reaches the same columns, so the rule is judged
 * where every writer meets: the `sys_user` row guard
 * (`registerServiceAccountRowGuard`, `service-account-identity.ts`), which
 * calls {@link judgeServiceAccountStopWrite} on an update of an AI service
 * account's row, and {@link judgeServiceAccountStopInsert} on its insert.
 *
 * ## What is refused, outside the resume door
 *
 *  1. **Lifting the stop.** A write of `banned` as anything but on, on an
 *     account whose ban flag is set.
 *  2. **Giving it an expiry.** A write of a non-empty `ban_expires`, on an
 *     update or on the insert that creates the account: the stop lasts until
 *     it is resumed through the door that checks the owner.
 *  3. **Relabelling a stop in force.** A write of a different `ban_reason` on
 *     an account whose ban holds: the reason decides who may resume it (a
 *     platform administrator's stop only a platform administrator lifts), so
 *     relabelling it would hand the lift to someone else. The one relabel
 *     admitted is a platform administrator's ban of a stop this family
 *     wrote, which hands the lift to a platform administrator only (below).
 *
 * What stays open: stopping a running account (or one whose ban has lapsed),
 * with any reason and no expiry, and clearing the expiry of a stop in force,
 * which makes it last (`service-account-owner-leaves.ts` does exactly that
 * when the owner is disabled, and `/admin/ban-user` on a platform
 * administrator's timed stop).
 *
 * A write may name a column in both spellings (`ban_reason` and
 * `banReason`); every spelling it names is judged, and one that fails refuses
 * the write.
 *
 * The refusal is `403 PERMISSION_DENIED`, the engine-policy shape both
 * transports already map (the auth adapter's `rethrowAsBetterAuthError`, the
 * REST data layer's `mapDataError`), naming the resume door.
 *
 * ## The two admissions, each spent on one write
 *
 *  - **Resume** ({@link runAsServiceAccountResume}): the lift, written by the
 *    resume door after it has judged the account's organization and owner.
 *    It admits that one write whole.
 *  - **A platform administrator's ban** ({@link runAsPlatformAdministratorBan}):
 *    `/admin/ban-user` on an account whose stop in force is this family's
 *    (a suspension, its owner's leaving, deactivation or ban). The
 *    administrator's reason replaces it, so the stop becomes one only a
 *    platform administrator resumes. It admits rule 3 only: from a stored
 *    reason this family wrote, to the one reason the door named, which is
 *    not one this family writes. A platform administrator's stop is never
 *    relabelled, under this admission or any other; rules 1 and 2 still hold.
 *
 * Each admission names the one account it was opened for, and is spent by
 * the first write of a ban column on that account's row, whatever its
 * verdict; when the door's own work returns, it is spent too. So no other
 * writer, no other account in the same request, and no write the door's work
 * scheduled to land later (a timer, a queued callback) borrows it.
 *
 * Judged on every path that binds the stored row as `previous`: a by-id write,
 * and each row of a multi-row (`where`, `multi: true`) update, which the
 * engine dispatches row by row with that row's pre-image
 * (`@objectstack/objectql`, `engine-hook-dispatch.ts`). A write with no stored
 * row lands on nothing.
 */

import { AsyncLocalStorage } from 'node:async_hooks';
import { isUserBanInForce } from '@objectstack/core';

/** The `sys_user` ban columns, in both spellings a writer may hand the engine. */
const BANNED = ['banned'] as const;
const BAN_REASON = ['ban_reason', 'banReason'] as const;
const BAN_EXPIRES = ['ban_expires', 'banExpires'] as const;

/** Every spelling of a ban column; a write that names none of them is not judged here. */
export const SERVICE_ACCOUNT_STOP_FIELDS: readonly string[] = Object.freeze([...BANNED, ...BAN_REASON, ...BAN_EXPIRES]);

/**
 * One door's admission: the account it was opened for, what it admits, and
 * whether a write has spent it. The object is shared by every async frame the
 * door's work starts, so spending it in one frame spends it in all of them.
 */
type Admission =
  | { accountId: string; act: 'resume'; spent: boolean }
  | {
      accountId: string;
      act: 'platform-administrator-ban';
      reason: string;
      isFamilyReason: (reason: unknown) => boolean;
      spent: boolean;
    };

const admissionScope = new AsyncLocalStorage<Admission>();

async function runAdmitted<T>(admission: Admission, work: () => Promise<T>): Promise<T> {
  try {
    return await admissionScope.run(admission, work);
  } finally {
    // Spent when the door's work returns, whether or not a write spent it: a
    // write the work scheduled to land later finds no admission.
    admission.spent = true;
  }
}

/**
 * Run `work` as the resume door's lift of `accountId`'s stop. Only the resume
 * door calls this, after it has judged the account's organization and owner.
 * The admission is spent by the first write of a ban column on that account.
 */
export function runAsServiceAccountResume<T>(accountId: string, work: () => Promise<T>): Promise<T> {
  return runAdmitted({ accountId, act: 'resume', spent: false }, work);
}

/**
 * Run `work` as `/admin/ban-user`'s write of `reason` over `accountId`'s stop
 * in force, which the door has found to be this family's own. Admits that
 * relabel (rule 3) only, on the first write of a ban column on that account,
 * and only from a stored reason `isFamilyReason` names to `reason`, which it
 * does not name; a lift or an expiry is still refused. The predicate is the
 * lifecycle module's (`isServiceAccountSuspensionReason`), handed in so this
 * module imports none of the modules that import it.
 */
export function runAsPlatformAdministratorBan<T>(
  accountId: string,
  reason: string,
  isFamilyReason: (reason: unknown) => boolean,
  work: () => Promise<T>,
): Promise<T> {
  return runAdmitted({ accountId, act: 'platform-administrator-ban', reason, isFamilyReason, spent: false }, work);
}

/** Spend and return the admission open for `accountId`, if one is. */
function spendAdmission(accountId: string | undefined): Admission | undefined {
  const admission = admissionScope.getStore();
  if (accountId === undefined || !admission || admission.spent || admission.accountId !== accountId) return undefined;
  admission.spent = true;
  return admission;
}

const has = (data: Record<string, unknown>, key: string): boolean =>
  Object.prototype.hasOwnProperty.call(data, key);

/** The value of every spelling of a column the write names; empty when it names none. */
function written(data: Record<string, unknown>, keys: readonly string[]): unknown[] {
  return keys.filter((key) => has(data, key)).map((key) => data[key]);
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

const NO_EXPIRY_REFUSAL =
  'This user is an AI service account, and its suspension has no expiry: it lasts until it is resumed through '
  + `${RESUME_DOOR}. Nothing was changed.`;

/**
 * Judge the ban columns of a new AI service account's row (rule 2 at
 * creation): a stop it is created with has no expiry either. Throws the
 * refusal; returns when the insert may land. The caller has already decided
 * the row is an AI service account.
 */
export function judgeServiceAccountStopInsert(data: Record<string, unknown>): void {
  if (written(data, BAN_EXPIRES).some((expires) => !isEmpty(expires))) throw refuse(NO_EXPIRY_REFUSAL);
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
  const admission = spendAdmission(typeof previous.id === 'string' ? previous.id : undefined);
  if (admission?.act === 'resume') return;

  if (isOnFlag(previous.banned) && written(data, BANNED).some((banned) => !isOnFlag(banned))) {
    throw refuse(
      'This user is an AI service account, and its suspension is lifted only through the door that checks its '
        + `accountable owner: ${RESUME_DOOR}. Nothing was changed.`,
    );
  }
  if (written(data, BAN_EXPIRES).some((expires) => !isEmpty(expires))) throw refuse(NO_EXPIRY_REFUSAL);
  const storedReason = previous.ban_reason ?? previous.banReason ?? null;
  const relabelAdmitted = (reason: unknown): boolean =>
    admission?.act === 'platform-administrator-ban'
    && reason === admission.reason
    && admission.isFamilyReason(storedReason)
    && !admission.isFamilyReason(reason);
  const relabels = written(data, BAN_REASON).some(
    (reason) => !relabelAdmitted(reason) && (reason ?? null) !== storedReason,
  );
  if (relabels && isUserBanInForce(previous as never, nowMs)) {
    throw refuse(
      'This user is an AI service account that is already suspended, and its suspension keeps its own reason. It is '
        + `lifted only through ${RESUME_DOOR}. Nothing was changed.`,
    );
  }
}
