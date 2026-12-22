// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0151 D6] An AI service account's stop, held at its own row.
 *
 * An AI service account runs only while its accountable owner's account is
 * active, and its stop (the ban columns: `banned`, `ban_reason`,
 * `ban_cause`, `ban_expires`) is lifted through one door only:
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
 *  3. **Relabelling a stop in force.** A write of a different `ban_reason`,
 *     or a different `ban_cause`, on an account whose ban holds: the cause
 *     (or, on a row written before the cause existed, the English reason)
 *     decides who may resume it (a platform administrator's stop only a
 *     platform administrator lifts), so relabelling it would hand the lift to
 *     someone else. The one relabel admitted is a platform administrator's ban
 *     of a stop this family wrote, which hands the lift to a platform
 *     administrator only (below).
 *
 * What stays open: stopping a running account (or one whose ban has lapsed),
 * with any reason and no expiry, and clearing the expiry of a stop in force,
 * which makes it last (`service-account-owner-leaves.ts` does exactly that
 * when the owner is disabled, and `/admin/ban-user` on a platform
 * administrator's timed stop).
 *
 * A write may name a column in both spellings (`ban_reason` and
 * `banReason`); every spelling it names is judged, and one that fails refuses
 * the write. An empty value and `null` are the same label.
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
 *    administrator's reason replaces it and its cause is cleared, so the stop
 *    becomes one only a platform administrator resumes. It admits rule 3
 *    only, from a stored stop this family wrote: the reason to the one reason
 *    the door named (which is not one this family wrote), and the cause to
 *    none. A platform administrator's stop is never relabelled, under this
 *    admission or any other; rules 1 and 2 still hold.
 *
 * Each admission names the one account it was opened for. The resume
 * admission is spent by the first write of a ban column on that account's
 * row, whatever its verdict. The ban admission has two halves, the reason and
 * the cause: each write spends the halves it names, and a write of a ban
 * column that names neither spends both. The door's write names both (the
 * vendor's adapter clears the cause in the write that lands the reason,
 * `user-ban-write.ts`), so one write spends the admission; the halves hold
 * for a writer that names them in two writes. When the door's
 * own work returns, every admission is spent. So no other writer, no other
 * account in the same request, and no write the door's work scheduled to land
 * later (a timer, a queued callback) borrows it.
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
const BAN_CAUSE = ['ban_cause', 'banCause'] as const;
const BAN_EXPIRES = ['ban_expires', 'banExpires'] as const;

/** Every spelling of a ban column; a write that names none of them is not judged here. */
export const SERVICE_ACCOUNT_STOP_FIELDS: readonly string[] = Object.freeze([
  ...BANNED,
  ...BAN_REASON,
  ...BAN_CAUSE,
  ...BAN_EXPIRES,
]);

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
      /** The reason the door writes; `null` when the administrator gave none. */
      reason: string | null;
      /** Is the stored row's stop this family's (its cause, or its English reason before the cause)? */
      isFamilyStop: (row: Record<string, unknown>) => boolean;
      /** Is this reason one this family wrote before the cause existed? */
      isFamilyReason: (reason: unknown) => boolean;
      reasonSpent: boolean;
      causeSpent: boolean;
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
 * relabel (rule 3) only: from a stored stop `isFamilyStop` names, the reason to
 * `reason` (which `isFamilyReason` does not name) and the cause to none, each
 * on the first write on that account that names it; a lift or an expiry is
 * still refused. The predicates are the lifecycle module's
 * (`isServiceAccountFamilyStop`, `isServiceAccountSuspensionReason`), handed
 * in so this module imports none of the modules that import it.
 */
export function runAsPlatformAdministratorBan<T>(
  accountId: string,
  reason: string | null,
  predicates: {
    isFamilyStop: (row: Record<string, unknown>) => boolean;
    isFamilyReason: (reason: unknown) => boolean;
  },
  work: () => Promise<T>,
): Promise<T> {
  return runAdmitted(
    {
      accountId,
      act: 'platform-administrator-ban',
      reason,
      isFamilyStop: predicates.isFamilyStop,
      isFamilyReason: predicates.isFamilyReason,
      reasonSpent: false,
      causeSpent: false,
      spent: false,
    },
    work,
  );
}

const has = (data: Record<string, unknown>, key: string): boolean =>
  Object.prototype.hasOwnProperty.call(data, key);

/** What an admission admits of one write: the whole write, or the halves of a ban's relabel. */
type Spent =
  | { act: 'resume' }
  | { act: 'platform-administrator-ban'; admission: Extract<Admission, { act: 'platform-administrator-ban' }>; reason: boolean; cause: boolean };

/**
 * Spend the admission open for `accountId`, if one is, by this write: the
 * resume admission whole; the ban admission by the halves the write names
 * (both when it names neither), each half only once.
 */
function spendAdmission(accountId: string | undefined, data: Record<string, unknown>): Spent | undefined {
  const admission = admissionScope.getStore();
  if (accountId === undefined || !admission || admission.spent || admission.accountId !== accountId) return undefined;
  if (admission.act === 'resume') {
    admission.spent = true;
    return { act: 'resume' };
  }
  const namesReason = BAN_REASON.some((key) => has(data, key));
  const namesCause = BAN_CAUSE.some((key) => has(data, key));
  const reason = namesReason && !admission.reasonSpent;
  const cause = namesCause && !admission.causeSpent;
  if (namesReason || !namesCause) admission.reasonSpent = true;
  if (namesCause || !namesReason) admission.causeSpent = true;
  if (admission.reasonSpent && admission.causeSpent) admission.spent = true;
  return { act: 'platform-administrator-ban', admission, reason, cause };
}

/** The value of every spelling of a column the write names; empty when it names none. */
function written(data: Record<string, unknown>, keys: readonly string[]): unknown[] {
  return keys.filter((key) => has(data, key)).map((key) => data[key]);
}

const isEmpty = (v: unknown): boolean => v === undefined || v === null || v === '';

/** A stored or written label (`ban_reason`, `ban_cause`): an empty one is none. */
const label = (v: unknown): unknown => (isEmpty(v) ? null : v);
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
  const admission = spendAdmission(typeof previous.id === 'string' ? previous.id : undefined, data);
  if (admission?.act === 'resume') return;

  if (isOnFlag(previous.banned) && written(data, BANNED).some((banned) => !isOnFlag(banned))) {
    throw refuse(
      'This user is an AI service account, and its suspension is lifted only through the door that checks its '
        + `accountable owner: ${RESUME_DOOR}. Nothing was changed.`,
    );
  }
  if (written(data, BAN_EXPIRES).some((expires) => !isEmpty(expires))) throw refuse(NO_EXPIRY_REFUSAL);
  const storedReason = label(previous.ban_reason ?? previous.banReason);
  const storedCause = label(previous.ban_cause ?? previous.banCause);
  const ban = admission?.act === 'platform-administrator-ban' && admission.admission.isFamilyStop(previous)
    ? admission
    : undefined;
  const reasonAdmitted = (reason: unknown): boolean =>
    ban !== undefined
    && ban.reason
    && label(reason) === ban.admission.reason
    && !ban.admission.isFamilyReason(reason);
  const causeAdmitted = (cause: unknown): boolean => ban !== undefined && ban.cause && label(cause) === null;
  const relabels = written(data, BAN_REASON).some((reason) => !reasonAdmitted(reason) && label(reason) !== storedReason)
    || written(data, BAN_CAUSE).some((cause) => !causeAdmitted(cause) && label(cause) !== storedCause);
  if (relabels && isUserBanInForce(previous as never, nowMs)) {
    throw refuse(
      'This user is an AI service account that is already suspended, and its suspension keeps its own reason. It is '
        + `lifted only through ${RESUME_DOOR}. Nothing was changed.`,
    );
  }
}
