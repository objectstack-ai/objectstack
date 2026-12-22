// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The personal exceptions of one permission set (objectstack#41281, epic
 * objectstack#41276 phase 1; mockup `set:NAME:used`): the set given directly
 * to a person, not through a position, as `sys_user_permission_set` rows.
 *
 * A row the platform wrote and maintains (`isSystemPermissionSetGrant`: no
 * granter, or the organization-admin reconcile's marker) is listed as granted
 * by the system and is never an exception: it is not counted, and it offers no
 * write. The served count (`_directHolderCount`) reads the same rule.
 *
 * A row whose `valid_until` has passed has ended and is not listed: ending an
 * exception sets `valid_until` to now (the meaning an ended member row has),
 * it never deletes the row. A row with no `valid_until` that an administrator
 * wrote is a legacy one: it is marked and offered 补填到期, never cut off. The
 * exception is a set the account was created with (Create User, Add SSO users),
 * which the server records as `granted_at_account_creation`: it has no end by
 * design, so it is neither marked nor asked for one.
 */

import { isSystemPermissionSetGrant } from '@objectstack/spec/security';
import { epochOf, statusOf, type MemberStatus } from '../../positions/members/membersModel.js';

export const GRANT_OBJECT = 'sys_user_permission_set';
export const GRANT_SET_FIELD = 'permission_set';

/** Days before the end that a row is marked as ending soon, as the members tab marks them. */
export { ENDING_SOON_DAYS } from '../../positions/members/membersModel.js';

/** The end an add offers by default, in days from today (the mockup's 「默认 30 天」). */
export const DEFAULT_EXCEPTION_DAYS = 30;

/** One `sys_user_permission_set` row, by what the section shows and writes. */
export interface ExceptionRow {
  id: string;
  userId: string;
  permissionSet: string;
  /** The package the row names its set's holder by, or `null` (ADR-0150 D8). */
  permissionSetPackage: string | null;
  organizationId: string | null;
  grantedBy: string | null;
  validFrom: number | null;
  validUntil: number | null;
  reason: string;
  createdAt: number | null;
  /** The server recorded that the account was created with this set: no end by design. */
  accountCreation: boolean;
  /** The platform wrote it and maintains it: never an exception. */
  system: boolean;
}

function str(value: unknown): string {
  return value === null || value === undefined ? '' : String(value);
}

function rowsOfAnswer(res: unknown): Record<string, unknown>[] {
  const data = Array.isArray(res) ? res : (res as { data?: unknown } | null)?.data;
  return Array.isArray(data) ? (data.filter((r) => r && typeof r === 'object') as Record<string, unknown>[]) : [];
}

/** The rows of a `find` answer, parsed. */
export function exceptionRowsOf(res: unknown): ExceptionRow[] {
  return rowsOfAnswer(res)
    .map((r) => ({
      id: str(r.id),
      userId: str(r.user_id),
      permissionSet: str(r.permission_set),
      permissionSetPackage: str(r.permission_set_package) || null,
      organizationId: str(r.organization_id) || null,
      grantedBy: str(r.granted_by) || null,
      validFrom: epochOf(r.valid_from),
      validUntil: epochOf(r.valid_until),
      reason: str(r.reason),
      createdAt: epochOf(r.created_at),
      accountCreation: r.granted_at_account_creation === true,
      system: isSystemPermissionSetGrant(r),
    }))
    .filter((r) => r.id && r.userId);
}

/**
 * Is `row` a grant of this set? Its name is the set's, and the package it
 * names, if any, is the set's own: a set is (package, name), and a row naming
 * another app's set of the same name is that set's (ADR-0150 D8 R1).
 */
export function isRowOfSet(row: Pick<ExceptionRow, 'permissionSet' | 'permissionSetPackage'>, name: string, packageId: string | null): boolean {
  if (row.permissionSet !== name) return false;
  return row.permissionSetPackage === null || packageId === null || row.permissionSetPackage === packageId;
}

/** A row still listed: in force now, or starting later. An ended row is history. */
export function isListed(row: Pick<ExceptionRow, 'validFrom' | 'validUntil'>, nowMs: number): boolean {
  return statusOf(row, nowMs) !== 'ended';
}

export type ExceptionStatus = MemberStatus;
export { statusOf };

/** An exception an administrator wrote with no end: marked, and offered 补填到期. A set the account was created with is not one. */
export function isLegacyOpenEnded(row: Pick<ExceptionRow, 'system' | 'validUntil' | 'accountCreation'>): boolean {
  return !row.system && row.validUntil === null && !row.accountCreation;
}

/**
 * The people the section counts: holding an exception in force now, each
 * once. A system row, a scheduled row and an ended row count for nobody — the
 * basis the served `_directHolderCount` and the positions' head counts use.
 */
export function exceptionHolderCount(rows: readonly ExceptionRow[], nowMs: number): number {
  return new Set(rows.filter((r) => !r.system && statusOf(r, nowMs) === 'current').map((r) => r.userId)).size;
}

/**
 * The listed rows, in the order the section draws them: exceptions before
 * system rows; among exceptions the ones missing an end first (they need one),
 * then the soonest end, then the ones with no end by design; newest added
 * breaks a tie.
 */
export function orderRows(rows: readonly ExceptionRow[]): ExceptionRow[] {
  const endKey = (r: ExceptionRow) => (r.validUntil !== null ? r.validUntil : isLegacyOpenEnded(r) ? -Infinity : Infinity);
  return [...rows].sort((a, b) => {
    if (a.system !== b.system) return a.system ? 1 : -1;
    const byEnd = endKey(a) - endKey(b);
    if (byEnd !== 0 && !Number.isNaN(byEnd)) return byEnd;
    return (b.createdAt ?? 0) - (a.createdAt ?? 0);
  });
}

/** One person to give the set, and the ended row of theirs the add takes the place of, if any. */
export interface PlannedException {
  userId: string;
  replaces: string | null;
  /** The person's ended row is one the platform maintains: the add would delete it, so it is refused. */
  refusedSystemRow?: true;
}

/**
 * What giving `userId` the set writes. A person whose row is listed (in force
 * or starting later, theirs or the system's) is not offered: the add would do
 * nothing. A person whose row has ended gets a fresh row in its place: one
 * grant of a set per person and organization is a unique key, so the ended
 * row is removed and the new row is written in ONE atomic batch
 * (`planReAdd`, objectstack#42597, the shape a position member's re-add has
 * since objectstack#41805): both land or neither does, so a refusal leaves the
 * ended row as it was. The new row's `granted_by` and `created_at` name this
 * add; the removed row's end, reason and granter stay in the audit log's
 * delete entry.
 *
 * An ended row the platform maintains (`isSystemPermissionSetGrant`) is never
 * removed from here: the plan carries `refusedSystemRow` and the add writes
 * nothing, so the platform's own record of that grant stays as it wrote it.
 */
export function planException(userId: string, rows: readonly ExceptionRow[], nowMs: number, activeOrganizationId: string | null): PlannedException | null {
  const own = rows.filter((r) => r.userId === userId && (activeOrganizationId === null || r.organizationId === null || r.organizationId === activeOrganizationId));
  if (own.some((r) => isListed(r, nowMs))) return null;
  const ended = own.find((r) => statusOf(r, nowMs) === 'ended');
  if (ended?.system) return { userId, replaces: null, refusedSystemRow: true };
  return { userId, replaces: ended?.id ?? null };
}

/** One op of the cross-object `POST /batch`, as `DataSource.batchTransaction` takes it. */
export interface ExceptionBatchOp {
  object: string;
  action: 'create' | 'delete';
  id?: string;
  data?: Record<string, unknown>;
}

/**
 * Re-adding a person whose exception has ended (`replaces`, the ended row's
 * id): one atomic batch that removes the ended row and writes the new one, so
 * the unique key never answers a duplicate and a refusal of either op leaves
 * the ended row in place.
 */
export function planReAdd(setName: string, userId: string, replaces: string, validUntil: string, reason: string): ExceptionBatchOp[] {
  return [
    { object: GRANT_OBJECT, action: 'delete', id: replaces },
    { object: GRANT_OBJECT, action: 'create', data: newExceptionPayload(setName, userId, validUntil, reason) },
  ];
}

/** The payload of a new exception. The end and the reason are required (the card's rule for every new one). */
export function newExceptionPayload(setName: string, userId: string, validUntil: string, reason: string): Record<string, unknown> {
  return { user_id: userId, [GRANT_SET_FIELD]: setName, valid_until: validUntil, reason: reason.trim() };
}

/** What an add is missing, in the order the dialog asks: the person, the end, the reason. */
export function missingForAdd(choice: { userId: string | null; endDay: string | null; reason: string }): 'person' | 'end' | 'reason' | null {
  if (!choice.userId) return 'person';
  if (!choice.endDay) return 'end';
  if (!choice.reason.trim()) return 'reason';
  return null;
}
