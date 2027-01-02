// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#47724] The reassign a flow step makes (`approval-reassign-node.ts`): find
 * the request waiting on a record, say whose place moves, and hand it over
 * through `ApprovalService.reassign`, the door the *Reassign* action uses.
 *
 * What this adds to the door, and nothing else:
 *
 *  - the request is found by its record, and moved only where the run itself
 *    can reach it. One it cannot reach answers as none, whatever else the step
 *    names, so a run learns no more here than at the door;
 *  - a `from` that is not waiting moves nothing. The door reads such a `from`
 *    from an administrator or the system as a rescue and hands over the WHOLE
 *    request, which a flow reacting to a stale value never means. The door
 *    itself tests it ({@link SlotNotWaitingError}), on the slate it then claims
 *    its write on, so a slate that moves meanwhile is judged again;
 *  - a `from` names a person by their user id or their email, and moves the
 *    place that person holds under either;
 *  - an omitted `from` with several people waiting is refused, never read as
 *    all of them.
 */

import type { ApprovalReassignSkipReason } from '@objectstack/spec/automation';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import { pendingSlateOf } from './rows.js';

/** The reassign door was told to move only a waiting slot, and `from` is not one. */
export class SlotNotWaitingError extends Error {
  constructor(readonly from: string) {
    super(`INVALID_STATE: '${from}' is not waiting on this request`);
    this.name = 'SlotNotWaitingError';
  }
}

export interface StepReassignInput {
  object: string;
  recordId: string;
  to: string;
  /** `undefined`: not named. `null`: named, and it came out empty. */
  from?: string | null;
  comment?: string;
}

export type StepReassignOutcome =
  | { reassigned: true; requestId: string }
  | { reassigned: false; reason: ApprovalReassignSkipReason };

/** What the hand-over reads and calls, all of it the service's own. */
export interface StepReassignHost {
  /** The stored row of the request waiting on the record: a system run's own read, the platform's for a person's run. */
  pendingRow(object: string, recordId: string): Promise<any | undefined>;
  /** Whether `context` may read the request. */
  mayRead(raw: any, context: ExecutionContext): Promise<boolean>;
  /** Every address a slate can hold the person `address` names under: a user id and an email name one person. */
  personSlotAddresses(address: string): Promise<readonly string[]>;
  reassign(
    requestId: string,
    input: { actorId: string; to: string; from: string; comment?: string; onlyWaitingSlot: true },
    context: ExecutionContext,
  ): Promise<unknown>;
}

const skipped = (reason: ApprovalReassignSkipReason): StepReassignOutcome => ({ reassigned: false, reason });

export async function reassignWaitingOnRecord(
  host: StepReassignHost, input: StepReassignInput, context: ExecutionContext,
): Promise<StepReassignOutcome> {
  const raw = await host.pendingRow(input.object, input.recordId);
  if (!raw || !(await host.mayRead(raw, context))) return skipped('no_pending_request');
  const requestId = String(raw.id);
  const pending = pendingSlateOf(raw);

  let from: string;
  if (input.from === undefined) {
    if (pending.length === 0) {
      throw new Error(
        `INVALID_STATE: the request waiting on ${input.object}/${input.recordId} names nobody, so there is no place to `
        + 'hand over. An administrator can give it an approver with Reassign. Nothing was reassigned.',
      );
    }
    if (pending.length !== 1) {
      throw new Error(
        `VALIDATION_FAILED: ${pending.length} approvers wait on ${input.object}/${input.recordId}, so the step `
        + 'cannot tell whose place to hand over. Set `from` to the one it replaces. Nothing was reassigned.',
      );
    }
    from = pending[0]!;
  } else {
    const named = input.from?.trim();
    if (!named) return skipped('from_not_waiting');
    const held = pending.includes(named)
      ? named : (await host.personSlotAddresses(named)).find((address) => pending.includes(address));
    if (held === undefined) return skipped('from_not_waiting');
    from = held;
  }
  const to = input.to.trim();
  if (to === from || (await host.personSlotAddresses(to)).includes(from)) return skipped('same_approver');

  // The person whose write started the run, else the flow itself: a system
  // call names its actor, and the history records the person alone.
  const actorId = context.userId ?? (context as { actor?: string }).actor ?? 'svc:flow';
  try {
    await host.reassign(requestId, { actorId: String(actorId), to, from, comment: input.comment, onlyWaitingSlot: true }, context);
  } catch (err) {
    if (err instanceof SlotNotWaitingError) return skipped('from_not_waiting');
    // Decided, recalled or sent back while this step was at work. Another
    // request open on the record by then is judged from the start.
    const now = await host.pendingRow(input.object, input.recordId);
    if (!now) return skipped('no_pending_request');
    if (String(now.id) !== requestId) return reassignWaitingOnRecord(host, input, context);
    throw err;
  }
  return { reassigned: true, requestId };
}
