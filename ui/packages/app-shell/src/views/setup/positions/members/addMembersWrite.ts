// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The write that makes people members of a position, shared by the Members tab
 * and by the notice an app shows for its positions nobody holds
 * (objectstack#44221). It is an ordinary write of `sys_user_position` rows as
 * the signed-in user, so the server judges it, records who granted the
 * position, and audits it.
 *
 * A person whose row has ended is re-added in one batch that removes the ended
 * row and writes the fresh one; anyone else gets one new row. Each person's
 * write stands alone: a refusal names the person and the reason, and the
 * others still land.
 *
 * A refused duplicate is a concurrent add, or the older rule of an upgraded
 * database (`refusedByOneRowPerPerson`), where trying again answers the same.
 * The rows read again tell the two apart.
 */

import { extractWriteErrorMessage } from '@object-ui/react';
import type { AddMembersChoice } from './AddMembersDialog.js';
import type { MembersCopy } from './membersCopy.js';
import {
  MEMBER_OBJECT,
  MEMBER_PAGE_SIZE,
  MEMBER_POSITION_FIELD,
  isAuthorityRefusal,
  isRowAlreadyGone,
  isRowAlreadyThere,
  memberRowsOf,
  newRowPayload,
  planAdditions,
  planReAdd,
  refusedByOneRowPerPerson,
  validUntilForEndDay,
  type MemberBatchOp,
  type MemberRow,
} from './membersModel.js';

/** The slice of a `DataSource` an add writes through. */
export interface AddMembersTarget {
  find: (object: string, query: Record<string, unknown>) => Promise<unknown>;
  create: (object: string, body: Record<string, unknown>) => Promise<unknown>;
  /** The cross-object `POST /batch`: every op commits, or none does. */
  batchTransaction: (operations: MemberBatchOp[]) => Promise<unknown>;
}

/** The server's sentence out of a refused call, or `''` when it gave none. */
export const said = (err: unknown): string => extractWriteErrorMessage(err) ?? '';

/** A refused write's reason: the caller's authority in the UI's words, otherwise the server's sentence. */
export const reasonOf = (err: unknown, c: MembersCopy): string => {
  const detail = said(err);
  if (!isAuthorityRefusal(err)) return detail || c('write.refused');
  return detail ? c('write.outsideAuthorityDetail', { detail }) : c('write.outsideAuthority');
};

/**
 * Of the people whose write in `unitId` was refused as a duplicate, those the
 * older rule of an upgraded database refuses (`refusedByOneRowPerPerson`), by
 * their rows of `position` read again. A read that fails tells nothing apart:
 * the refusal then reads as a concurrent change.
 */
export async function heldToOneRow(
  source: Pick<AddMembersTarget, 'find'>,
  position: string,
  userIds: readonly string[],
  unitId: string | null,
  organizationId: string | null,
): Promise<Set<string>> {
  let rows: MemberRow[] = [];
  try {
    rows = memberRowsOf(
      await source.find(MEMBER_OBJECT, {
        $filter: { [MEMBER_POSITION_FIELD]: position, user_id: { $in: [...userIds] } },
        $top: MEMBER_PAGE_SIZE,
      }),
    );
  } catch {
    // Nobody is named: see above.
  }
  return new Set(userIds.filter((id) => refusedByOneRowPerPerson(rows, id, unitId, organizationId)));
}

export interface AddMembersOutcome {
  /** The people whose row was written. */
  added: string[];
  /** The refusal text to show, or `null` when every person landed. */
  refusal: string | null;
}

export async function addMembers(
  target: AddMembersTarget,
  choice: AddMembersChoice,
  opts: {
    /** The position's name. */
    position: string;
    /** The position's rows as last read, which say whose row has ended. */
    rows: readonly MemberRow[];
    activeOrganizationId: string | null;
    zone: string;
    /** A person's name where the caller has read it; the choice's own label otherwise. */
    nameOf?: (userId: string) => string | undefined;
    /** The sentence for a batch nobody could confirm, or that was not taken now (`saveOutcomeMessage`). */
    outcomeOf?: (err: unknown) => string | null;
    c: MembersCopy;
  },
): Promise<AddMembersOutcome> {
  const { position, rows, activeOrganizationId, zone, nameOf, outcomeOf, c } = opts;
  const validUntil = choice.endDay ? validUntilForEndDay(choice.endDay, zone) : null;
  const plan = planAdditions(choice.userIds, rows, choice.businessUnitId, Date.now(), activeOrganizationId);
  const failures: string[] = [];
  const failed = (userId: string, reason: string) => {
    const name = nameOf?.(userId) ?? choice.labels[userId] ?? userId;
    failures.push(c('add.failedLine', { name, reason }));
  };
  const duplicates: string[] = [];
  let conflict = plan.length < new Set(choice.userIds).size;
  const added: string[] = [];
  for (const step of plan) {
    try {
      if (step.replaces) {
        // One request: the ended row goes and the fresh one lands, or neither.
        await target.batchTransaction(planReAdd(position, step.userId, step.replaces, choice, zone).operations);
      } else {
        await target.create(
          MEMBER_OBJECT,
          newRowPayload(position, step.userId, {
            validUntil,
            businessUnitId: choice.businessUnitId,
            reason: choice.reason,
          }),
        );
      }
      added.push(step.userId);
    } catch (err) {
      if (isRowAlreadyThere(err)) duplicates.push(step.userId);
      else if (isRowAlreadyGone(err)) conflict = true;
      else failed(step.userId, outcomeOf?.(err) ?? reasonOf(err, c));
    }
  }
  if (duplicates.length > 0) {
    const held = await heldToOneRow(target, position, duplicates, choice.businessUnitId, activeOrganizationId);
    for (const userId of duplicates) {
      if (held.has(userId)) failed(userId, c('write.oneRowPerPerson'));
      else conflict = true;
    }
  }
  const lines: string[] = [];
  if (conflict) lines.push(c('write.conflict'));
  if (failures.length > 0) lines.push(c('add.someFailed', { count: failures.length }), ...failures);
  return { added, refusal: lines.length > 0 ? lines.join('\n') : null };
}
