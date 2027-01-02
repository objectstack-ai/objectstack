// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#30205] A banned user's open work: how much of it there is, and one
 * optional bulk hand-over to someone else.
 *
 * Banning a user signs them out and keeps them out, but the records they own
 * and the records assigned to them stay where they were, and nobody is told.
 * This module answers the two questions an administrator has at that moment —
 * "how many records does this person hold?" and "hand them to someone" — and
 * the predicate the write path uses to stop new work landing on a banned user.
 *
 * ## Which records count
 *
 * Every business object's user reference: a field whose target is
 * {@link USER_OBJECT} (a `user` field, or a `lookup` to it). That includes the
 * platform's `owner_id`, which is itself a lookup to the user object, and the
 * app's own fields such as an `assignee`. Left out, on purpose:
 *
 * - `readonly` fields: `created_by` / `updated_by` record who did something,
 *   not who holds the work, and moving them would rewrite history. `system`
 *   alone does not exclude a field: it marks a column the platform provides,
 *   and the injected `owner_id` is one (`OWNER_FIELD_DEF` is `system: true`,
 *   `readonly: false`, because ownership is transferable).
 * - `managedBy` objects: an object that declares who manages its rows is
 *   infrastructure, not work. `sys_user_permission_set.user_id` is a grant
 *   (`managedBy: 'system-data'`), and moving it would move the person's
 *   permissions; a session, a membership, a notification or an audit row is
 *   the same. The object's own declaration decides, not its name: a platform
 *   object that declares no `managedBy` is an ordinary customizable object,
 *   and its people hold work in it like in any other. `sys_task` (its owner
 *   and its assignee) and `sys_note` (its owner) are those, so a departing
 *   person's tasks and notes are counted and handed over (#40895).
 * - a column the platform registers but provisions no storage for (an injected
 *   anchor on a federated object, `unprovisionedInjectedColumns`).
 *
 * Beside the records, the approval requests waiting on the user (#47939) when
 * the host hands over its approvals service: counted and reassigned through
 * that service, never by a write to its tables (`user-pending-approvals.ts`).
 *
 * ## Counted, but not handed over
 *
 * Two kinds of holding are counted and never moved, and the count answer says
 * which (`transferable: false` with a {@link UserAssignedWorkHoldReason}):
 *
 * - `multi_valued`: a multi-valued user field (any member names the user).
 *   Replacing one member of a list is a different edit from reassigning a
 *   record.
 * - `transfer_off`: the platform owner column (`owner_id`) of an object whose
 *   Change Owner switch is off. Whether an object's owner can be handed to
 *   someone else is a property of the object, not of this door, so the
 *   hand-over asks the one resolution Change Owner asks
 *   (`resolveUserActionTransfer`, `@objectstack/spec/data`;
 *   `change-record-owner.ts` refuses by it): an object that turns
 *   `userActions.transfer` off keeps its owners where they are, and an object
 *   that omits the switch takes the default its `sharingModel` implies. That
 *   default is off on a `controlled_by_parent` detail, where the owner is
 *   usually the person who did the work (a timesheet, an expense, a line
 *   item) and a row that names its master is reached through that master
 *   (ADR-0055), so handing the master over hands over its access. An author
 *   whose detail has a real owner (a contact under an account) turns the
 *   switch on, and the hand-over then moves that owner like any other. The
 *   rule is per object, so on a switched-off detail with an OPTIONAL master
 *   (ADR-0055 as amended) a row whose master reference is empty keeps its
 *   owner too; a holder of Modify All on the detail moves it by hand. The
 *   switch governs only `owner_id`, and only where it is the platform's
 *   reassignable owner (`isTransferEligible`): the object's own user fields
 *   (an `approver`, an `assignee`) are app-authored work and are handed over
 *   whatever the switch says.
 *
 * Both are still counted, so the administrator knows the records exist and
 * why they stay.
 *
 * ## Whose reads and writes
 *
 * The CALLER's. Every count and every row read runs under the caller's own
 * context, so RBAC, row-level security and sharing decide what is counted —
 * "across the objects the administrator can read" — and an object the caller
 * cannot read is named in `unreadable` instead of being reported as zero.
 * Every transfer write is an ordinary `update` under the same context, so
 * sharing, validation rules and hooks apply to each row as they would to a
 * hand edit, and a row the caller may not change is reported as a failure.
 * Nothing here elevates except reading the TARGET user's ban state, which is
 * a fact about the user and not about the caller's visibility (see
 * {@link isUserBanInForce}).
 *
 * ## Bounded, repeatable, never in the ban's way
 *
 * At most {@link USER_ASSIGNED_WORK_FIELD_CAP} (object, field) pairs are
 * counted, and the answer says `truncated` past that. One transfer call moves
 * at most {@link USER_WORK_TRANSFER_ROW_CAP} rows and answers how many still
 * name the user (`remaining`), so a caller repeats it until that is zero or a
 * call moves nothing: what is refused stays, and stays in `remaining`. The
 * ban itself neither waits for nor depends on any of this: a ban can be urgent.
 */

import {
  isTransferEligible,
  referenceTargetOf,
  resolveUserActionTransfer,
  unprovisionedInjectedColumns,
} from '@objectstack/spec/data';
import { SystemFieldName } from '@objectstack/spec/system';
import { askingOwnersOnce } from './owner-read-answers.js';
import { isUserBanInForce, USER_BAN_FIELDS } from './user-ban.js';
import {
  countPendingApprovals,
  PENDING_APPROVAL_FIELD,
  PENDING_APPROVAL_OBJECT,
  reassignPendingApprovals,
  type UserApprovalsSource,
} from './user-pending-approvals.js';

/** The platform user object every user reference targets. */
const USER_OBJECT = 'sys_user';

/**
 * Why a counted holding is not handed over: a multi-valued user field, or the
 * owner column of an object whose Change Owner switch is off.
 */
export type UserAssignedWorkHoldReason = 'multi_valued' | 'transfer_off';

/**
 * Does this object keep its platform owner where it is? True when `owner_id`
 * is the platform's reassignable owner (`isTransferEligible`) and the object's
 * Change Owner switch resolves off (`resolveUserActionTransfer`, the one
 * resolution Change Owner refuses by). An `owner_id` that is not the platform
 * owner (an author-declared field on an object the platform gives no owner)
 * answers false: that field is app-authored work.
 */
function ownerTransferOff(obj: unknown): boolean {
  return isTransferEligible(obj) && !resolveUserActionTransfer(obj).enabled;
}

/** At most this many (object, field) pairs are counted in one answer. */
export const USER_ASSIGNED_WORK_FIELD_CAP = 200;

/** At most this many rows are moved by one transfer call. */
export const USER_WORK_TRANSFER_ROW_CAP = 500;

/** At most this many failed rows are described per (object, field) pair. */
export const USER_WORK_FAILURE_SAMPLE = 10;

/** One user reference a record can hold work through. */
export interface UserAssignedWorkField {
  object: string;
  field: string;
  /** A multi-valued user field: counted, never transferred. */
  multiple: boolean;
  /** Whether a hand-over moves this field's records. */
  transferable: boolean;
  /** Why not, present exactly when `transferable` is false. */
  reason?: UserAssignedWorkHoldReason;
}

interface ObjectLike {
  name?: unknown;
  managedBy?: unknown;
  fields?: unknown;
}

/**
 * The user references the records of `objects` hold work through, in
 * declaration order, and whether the cap cut the list short.
 */
export function userAssignedWorkFields(
  objects: Iterable<unknown>,
  cap: number = USER_ASSIGNED_WORK_FIELD_CAP,
): { fields: UserAssignedWorkField[]; truncated: boolean } {
  const fields: UserAssignedWorkField[] = [];
  for (const candidate of objects) {
    const obj = candidate as ObjectLike;
    const name = typeof obj?.name === 'string' ? obj.name : undefined;
    if (!name) continue;
    // Infrastructure declares itself (see "Which records count"); a `sys_`
    // name alone does not exempt an object.
    if (obj.managedBy !== undefined && obj.managedBy !== null) continue;
    if (!obj.fields || typeof obj.fields !== 'object') continue;
    const phantom = new Set(unprovisionedInjectedColumns(obj as any));
    let ownerOff: boolean | undefined;
    for (const [field, def] of Object.entries(obj.fields as Record<string, unknown>)) {
      if (phantom.has(field)) continue;
      if (referenceTargetOf(def) !== USER_OBJECT) continue;
      const d = def as { readonly?: unknown; multiple?: unknown };
      if (d.readonly === true) continue;
      if (fields.length >= cap) return { fields, truncated: true };
      const multiple = d.multiple === true;
      const reason: UserAssignedWorkHoldReason | undefined = multiple
        ? 'multi_valued'
        : field === SystemFieldName.OWNER_ID && (ownerOff ??= ownerTransferOff(obj))
          ? 'transfer_off'
          : undefined;
      fields.push(reason
        ? { object: name, field, multiple, transferable: false, reason }
        : { object: name, field, multiple, transferable: true });
    }
  }
  return { fields, truncated: false };
}

/**
 * The slice of the data engine this module reads and writes through — the
 * engine's own public methods, so every call takes the ordinary path.
 */
export interface UserWorkEngine {
  getConfigs(): Record<string, unknown>;
  /** A disabled package's object serves no data door, so it holds no work to count. */
  readonly registry?: { isObjectPackageDisabled?(name: string): boolean };
  count(object: string, query?: any): Promise<number>;
  find(object: string, query?: any): Promise<any[]>;
  update(object: string, data: any, options?: any): Promise<unknown>;
}

/** The registered objects a data door serves: a disabled package's are left out. */
function servedObjects(engine: UserWorkEngine): unknown[] {
  const disabled = engine.registry?.isObjectPackageDisabled?.bind(engine.registry);
  return Object.values(engine.getConfigs() ?? {}).filter((obj) => {
    const name = (obj as ObjectLike | undefined)?.name;
    return !(disabled && typeof name === 'string' && disabled(name) === true);
  });
}

/** The filter that matches the records a field holds `userId` in. */
function holdsUser(ref: UserAssignedWorkField, userId: string): Record<string, unknown> {
  return { [ref.field]: ref.multiple ? { $contains: userId } : userId };
}

/** One (object, field) pair's count. */
export interface UserAssignedWorkCount {
  object: string;
  field: string;
  count: number;
  /** Whether a hand-over moves these records. */
  transferable: boolean;
  /** Why not, present exactly when `transferable` is false. */
  reason?: UserAssignedWorkHoldReason;
}

/** What {@link countUserAssignedWork} answers. */
export interface UserAssignedWorkSummary {
  userId: string;
  /** Every pair with at least one record, in declaration order. */
  objects: UserAssignedWorkCount[];
  /** The sum of `objects[].count`: record-field holdings, not distinct records. */
  total: number;
  /** More pairs exist than were counted. */
  truncated: boolean;
  /** Objects whose count the caller's read refused or could not run. */
  unreadable: string[];
}

/**
 * The host's approvals service, asked when a call needs it; `undefined` where
 * the deployment has none. One that cannot be resolved throws, and the
 * approvals are then named in `unreadable`, never counted as none.
 */
export type UserApprovalsProvider = () => Promise<UserApprovalsSource | undefined>;

/**
 * Per-pair counts of the records that hold `userId`, read as the caller, after
 * the pending approvals that wait on them.
 */
export async function countUserAssignedWork(
  engine: UserWorkEngine,
  userId: string,
  context: unknown,
  options: { approvals?: UserApprovalsProvider } = {},
): Promise<UserAssignedWorkSummary> {
  const { fields, truncated } = userAssignedWorkFields(servedObjects(engine));
  const objects: UserAssignedWorkCount[] = [];
  const unreadable = new Set<string>();
  let total = 0;
  try {
    const approvals = await options.approvals?.();
    const waiting = approvals ? await countPendingApprovals(engine, approvals, userId, context) : 0;
    if (waiting > 0) {
      objects.push({ object: PENDING_APPROVAL_OBJECT, field: PENDING_APPROVAL_FIELD, count: waiting, transferable: true });
      total += waiting;
    }
  } catch {
    unreadable.add(PENDING_APPROVAL_OBJECT);
  }
  for (const ref of fields) {
    if (unreadable.has(ref.object)) continue;
    let count: number;
    try {
      count = await engine.count(ref.object, { where: holdsUser(ref, userId), context });
    } catch {
      unreadable.add(ref.object);
      continue;
    }
    if (!(count > 0)) continue;
    objects.push(ref.reason
      ? { object: ref.object, field: ref.field, count, transferable: false, reason: ref.reason }
      : { object: ref.object, field: ref.field, count, transferable: true });
    total += count;
  }
  return { userId, objects, total, truncated, unreadable: [...unreadable] };
}

/** A refusal of the transfer as a whole, before any row moves. */
export class UserWorkTransferRefusal extends Error {
  constructor(
    readonly status: number,
    readonly code: 'VALIDATION_ERROR' | 'RESOURCE_NOT_FOUND',
    message: string,
    readonly field?: { field: string; code: 'reference_not_found' | 'reference_user_banned' },
  ) {
    super(message);
    this.name = 'UserWorkTransferRefusal';
  }
}

/** One row a transfer could not move. */
export interface UserWorkTransferFailure {
  id: string;
  code: string;
  message: string;
}

/** One (object, field) pair's transfer outcome. */
export interface UserWorkTransferOutcome {
  object: string;
  field: string;
  updated: number;
  failed: number;
  /** The first {@link USER_WORK_FAILURE_SAMPLE} failures. */
  failures: UserWorkTransferFailure[];
}

/** What {@link transferUserAssignedWork} answers. */
export interface UserWorkTransferReport {
  fromUserId: string;
  toUserId: string;
  objects: UserWorkTransferOutcome[];
  updated: number;
  failed: number;
  /** Records the caller can read that still hold the user in a transferable field. */
  remaining: number;
  /**
   * `sys_approval_request` where the approvals could not be read or counted,
   * so neither the outcome nor `remaining` answers for them. Absent otherwise.
   */
  unreadable?: string[];
}

/**
 * How a serving door words a refused row: the code and the caller-facing
 * sentence its own write door would answer for the same throw. `undefined`
 * keeps the raw reading below.
 */
export type UserWorkFailureDescriber = (err: unknown, object: string) => { code: string; message: string } | undefined;

export function failureOf(id: unknown, err: unknown, object: string, describe?: UserWorkFailureDescriber): UserWorkTransferFailure {
  const described = describe?.(err, object);
  if (described) return { id: String(id), code: described.code, message: described.message.slice(0, 500) };
  const e = err as { code?: unknown; message?: unknown } | null;
  return {
    id: String(id),
    code: typeof e?.code === 'string' && e.code.length > 0 ? e.code : 'UPDATE_FAILED',
    message: String(e?.message ?? err).slice(0, 500),
  };
}

/**
 * Whether the caller's own read of `sys_user` returns `userId`. A read the
 * caller is refused outright (no read on users at all) answers `false`, as the
 * write path's caller read does; any other fault is the caller's to answer.
 */
async function callerReadsUser(engine: Pick<UserWorkEngine, 'find'>, userId: string, context: unknown): Promise<boolean> {
  try {
    const rows = await engine.find(USER_OBJECT, { where: { id: userId }, fields: ['id'], limit: 1, context });
    return rows.length > 0;
  } catch (err) {
    const e = err as { code?: unknown; status?: unknown; statusCode?: unknown } | null;
    if (e?.code === 'PERMISSION_DENIED' || e?.status === 403 || e?.statusCode === 403) return false;
    throw err;
  }
}

/**
 * Refuse, before any write, a hand-over target that names no user or a user
 * whose ban is in force ({@link UserWorkTransferRefusal}, naming `field` — the
 * request member that carried the id). Shared by this module's transfer and the
 * Change Owner endpoint (`change-record-owner.ts`), so a bulk hand-over refuses
 * once instead of failing every row the same way.
 *
 * The target is read the way the write path's reference check reads a user
 * (#29029): through the caller's own read door first. A user the caller cannot
 * read answers exactly as a user that exists nowhere (`404`,
 * `reference_not_found`), and its ban is never read. Only a user the caller
 * can read has its ban state read, elevated past the ban fields' own
 * visibility and inside the caller's tenant.
 */
export async function assertAssignableUser(
  engine: Pick<UserWorkEngine, 'find'>,
  userId: string,
  context: unknown,
  field: string,
): Promise<void> {
  const unknown = () =>
    new UserWorkTransferRefusal(404, 'RESOURCE_NOT_FOUND', `No user has id "${userId}"`, { field, code: 'reference_not_found' });
  if (!(await callerReadsUser(engine, userId, context))) throw unknown();
  const elevated = { ...((context as object | undefined) ?? {}), isSystem: true };
  const [target] = await engine.find(USER_OBJECT, {
    where: { id: userId },
    fields: [...USER_BAN_FIELDS],
    limit: 1,
    context: elevated,
  });
  if (!target) throw unknown();
  if (isUserBanInForce(target)) {
    throw new UserWorkTransferRefusal(400, 'VALIDATION_ERROR', `User "${userId}" is banned and cannot be assigned new records; pick an active user`, { field, code: 'reference_user_banned' });
  }
}

/**
 * Move up to {@link USER_WORK_TRANSFER_ROW_CAP} records from `fromUserId` to
 * `toUserId`, field by field, each as an ordinary update under the caller's
 * context, after the approval requests that wait on `fromUserId`, each by the
 * approvals service's own `reassign`. `objects`, when given, limits the
 * transfer to those object names.
 *
 * Refuses before any write when the target is the source, names no user, or
 * names a user whose ban is in force ({@link UserWorkTransferRefusal}).
 */
export async function transferUserAssignedWork(
  engine: UserWorkEngine,
  fromUserId: string,
  toUserId: string,
  context: unknown,
  options: {
    objects?: readonly string[];
    rowCap?: number;
    describeFailure?: UserWorkFailureDescriber;
    approvals?: UserApprovalsProvider;
  } = {},
): Promise<UserWorkTransferReport> {
  if (fromUserId === toUserId) {
    throw new UserWorkTransferRefusal(400, 'VALIDATION_ERROR', 'toUserId must name a different user than the one whose work is transferred');
  }
  await assertAssignableUser(engine, toUserId, context, 'toUserId');

  const only = options.objects && options.objects.length > 0 ? new Set(options.objects) : undefined;
  const { fields } = userAssignedWorkFields(servedObjects(engine));
  const refs = fields.filter((ref) => ref.transferable && (!only || only.has(ref.object)));
  let budget = options.rowCap ?? USER_WORK_TRANSFER_ROW_CAP;
  const objects: UserWorkTransferOutcome[] = [];
  let updated = 0;
  let failed = 0;
  let remaining = 0;
  const unreadable: string[] = [];
  if (options.approvals && (!only || only.has(PENDING_APPROVAL_OBJECT))) {
    const outcome: UserWorkTransferOutcome = {
      object: PENDING_APPROVAL_OBJECT, field: PENDING_APPROVAL_FIELD, updated: 0, failed: 0, failures: [],
    };
    try {
      const approvals = await options.approvals();
      if (approvals) {
        const { tried, moved } = await reassignPendingApprovals(engine, approvals, fromUserId, toUserId, context, budget, (id, err) => {
          outcome.failed += 1;
          if (outcome.failures.length < USER_WORK_FAILURE_SAMPLE) {
            outcome.failures.push(failureOf(id, err, PENDING_APPROVAL_OBJECT, options.describeFailure));
          }
        });
        budget -= tried;
        outcome.updated = moved;
        remaining += await countPendingApprovals(engine, approvals, fromUserId, context);
      }
    } catch {
      // What moved above is reported, and the approvals are named as unread:
      // `remaining` says nothing about them.
      unreadable.push(PENDING_APPROVAL_OBJECT);
    }
    if (outcome.updated > 0 || outcome.failed > 0) objects.push(outcome);
    updated += outcome.updated;
    failed += outcome.failed;
  }
  for (const ref of refs) {
    let rows: any[] = [];
    if (budget > 0) {
      try {
        rows = await engine.find(ref.object, { where: holdsUser(ref, fromUserId), fields: ['id'], limit: budget, context });
      } catch {
        // An object the caller cannot read holds nothing this caller can move.
        continue;
      }
    }
    const outcome: UserWorkTransferOutcome = { object: ref.object, field: ref.field, updated: 0, failed: 0, failures: [] };
    // [#48372] Every row goes to the one person, who is asked about once per object.
    await askingOwnersOnce(async () => {
      for (const row of Array.isArray(rows) ? rows : []) {
        if (row?.id === undefined || row?.id === null) continue;
        budget -= 1;
        try {
          await engine.update(ref.object, { [ref.field]: toUserId }, { where: { id: row.id }, context });
          outcome.updated += 1;
        } catch (err) {
          outcome.failed += 1;
          if (outcome.failures.length < USER_WORK_FAILURE_SAMPLE) outcome.failures.push(failureOf(row.id, err, ref.object, options.describeFailure));
        }
      }
    });
    try {
      remaining += await engine.count(ref.object, { where: holdsUser(ref, fromUserId), context });
    } catch {
      // Counted as unknown: the rows moved above are reported either way.
    }
    if (outcome.updated > 0 || outcome.failed > 0) objects.push(outcome);
    updated += outcome.updated;
    failed += outcome.failed;
  }
  return { fromUserId, toUserId, objects, updated, failed, remaining, ...(unreadable.length > 0 ? { unreadable } : {}) };
}
