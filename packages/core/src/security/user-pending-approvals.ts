// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#47939] The approval requests waiting on a banned user, beside the records
 * they hold (`user-assigned-work.ts`).
 *
 * A pending approval is work too, and no record field names it: the approvals
 * service keeps who a request waits on. So it is counted and handed over
 * through that service, never by a write to its tables:
 *
 * - **counted** as the caller sees it: the service's own count, filtered to the
 *   addresses a request can name the user under (their id, and the email of
 *   their account). A request addressed to a position waits on whoever holds
 *   the position, so it is not this person's. The service reads the caller's
 *   OWN id as every address they act under, their positions included, so for
 *   the caller the rows are read and only those that name them are kept;
 * - **handed over** by the service's `reassign`, one request at a time, as the
 *   caller. Every rule of the Reassign action applies, its audit row and its
 *   notification included, and a request it refuses is reported with its
 *   reason like any row of the hand-over. Only a slot the request still holds
 *   is ever named: for an administrator, `reassign` answers a `from` that is
 *   not waiting by replacing everybody who is.
 *
 * A refused request stays and spends the cap of one call like any refused
 * row, ahead of the records; `objects` leaves the approvals out.
 */

import type { IApprovalService } from '@objectstack/spec/contracts';

/** The object a pending approval is reported under. */
export const PENDING_APPROVAL_OBJECT = 'sys_approval_request';

/** The field of {@link PENDING_APPROVAL_OBJECT} that names whom a request waits on. */
export const PENDING_APPROVAL_FIELD = 'pending_approvers';

/** The page the approvals service serves a list in. */
const PAGE_ROWS = 200;

/** The part of the approvals service this reads and writes through. */
export type UserApprovalsSource = Pick<IApprovalService, 'countRequests' | 'listRequests' | 'getRequest' | 'reassign'>;

/** The one engine method asked here: the user's own row, for their email. */
interface UserReader {
  find(object: string, query?: any): Promise<any[]>;
}

/**
 * The addresses a request can name `userId` under. The email is read as the
 * caller: one who may not read users counts what names the id.
 */
async function approverAddressesOf(engine: UserReader, userId: string, context: unknown): Promise<string[]> {
  try {
    const [user] = await engine.find('sys_user', { where: { id: userId }, fields: ['id', 'email'], limit: 1, context });
    const email = typeof user?.email === 'string' ? user.email.trim() : '';
    return email ? [userId, email] : [userId];
  } catch (err) {
    const e = err as { code?: unknown; status?: unknown; statusCode?: unknown } | null;
    if (e?.code === 'PERMISSION_DENIED' || e?.status === 403 || e?.statusCode === 403) return [userId];
    throw err;
  }
}

/** A pending request that names the person, and the address it names them under. */
interface WaitingSlot {
  id: string;
  slot: string;
}

const callerIdOf = (context: unknown): string => String((context as { userId?: unknown } | undefined)?.userId ?? '');

/** The address of `addresses` the request waits on, if it waits on one. */
function slotHeld(row: { pending_approvers?: string[] | null } | null | undefined, addresses: string[]): string | undefined {
  return addresses.find((address) => row?.pending_approvers?.includes(address));
}

/** Up to `cap` of the pending requests that name one of `addresses`, of those the caller may see. */
async function waitingSlots(approvals: UserApprovalsSource, addresses: string[], context: unknown, cap: number): Promise<WaitingSlot[]> {
  const waiting: WaitingSlot[] = [];
  for (let offset = 0; waiting.length < cap; offset += PAGE_ROWS) {
    const page = await approvals.listRequests(
      { status: 'pending', approverId: addresses, limit: PAGE_ROWS, offset }, context as any,
    );
    for (const row of page) {
      const slot = slotHeld(row, addresses);
      if (slot !== undefined && waiting.length < cap) waiting.push({ id: row.id, slot });
    }
    if (page.length < PAGE_ROWS) break;
  }
  return waiting;
}

/** How many pending requests wait on `userId`, of those the caller may see. */
export async function countPendingApprovals(
  engine: UserReader,
  approvals: UserApprovalsSource,
  userId: string,
  context: unknown,
): Promise<number> {
  const addresses = await approverAddressesOf(engine, userId, context);
  if (userId === callerIdOf(context)) return (await waitingSlots(approvals, addresses, context, Infinity)).length;
  return approvals.countRequests({ status: 'pending', approverId: addresses }, context as any);
}

/**
 * Reassign up to `cap` of the pending requests that wait on `fromUserId` to
 * `toUserId`, as the caller. `onFailed` is told of each request the service
 * refused. Answers how many were tried and how many moved; a request that
 * stopped waiting on the person before its turn is neither moved nor failed.
 * One that stops between the read at its turn and the call is refused by the
 * service, and `onFailed` is told of it.
 */
export async function reassignPendingApprovals(
  engine: UserReader,
  approvals: UserApprovalsSource,
  fromUserId: string,
  toUserId: string,
  context: unknown,
  cap: number,
  onFailed: (requestId: string, err: unknown) => void,
): Promise<{ tried: number; moved: number }> {
  const addresses = await approverAddressesOf(engine, fromUserId, context);
  // Read whole before anything moves: a moved request leaves the list, and
  // would shift the pages behind it.
  const waiting = await waitingSlots(approvals, addresses, context, cap);
  const actorId = callerIdOf(context);
  let moved = 0;
  for (const { id, slot } of waiting) {
    try {
      // Read again at its turn: a decision, an escalation or another hand-over
      // may have taken the slot while the ones before it moved.
      const now = await approvals.getRequest(id, context as any);
      if (now?.status !== 'pending' || slotHeld(now, [slot]) === undefined) continue;
      await approvals.reassign(id, { actorId, from: slot, to: toUserId }, context as any);
      moved += 1;
    } catch (err) {
      onFailed(id, err);
    }
  }
  return { tried: waiting.length, moved };
}
