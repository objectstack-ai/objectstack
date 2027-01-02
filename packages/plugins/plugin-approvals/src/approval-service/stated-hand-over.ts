// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#48274] A reassign that states which hand-over it means (`handOver`).
 *
 * A call that names no `from` is read by what its caller holds: their own
 * place, or, for an administrator who holds none, the whole request. A page
 * that has not refreshed can be wrong about that. An administrator whose own
 * place had just been handed on was read as taking over the request, and every
 * other approver lost their place. So a caller that showed a person the request
 * first says which of the two it showed, and a hand-over that no longer fits
 * the slate is refused before anything is written:
 *
 *  - `own_place`: the caller holds no place any more;
 *  - `whole_request`: the caller holds one by now, or the places waiting are
 *    not the ones the caller was shown (`seenApprovers`, in any order).
 *
 * Judged on the slate the reassign then claims its write on. Who may take
 * over a whole request stays the door's rule, answered 403.
 * A call without the key is not judged here at all.
 * A leaf module: it imports nothing from `../approval-service.ts`.
 */

import { APPROVAL_HAND_OVERS, type ApprovalHandOver } from '@objectstack/spec/contracts';
import type { ApprovalSentenceRender } from '../admin-rescue-note.js';
import { reassignListChangedRefusal } from '../reassign-refusal-user-message.js';

/** What a reassign's input states about the hand-over it means. */
export interface StatedHandOver {
  from?: unknown;
  handOver?: unknown;
  seenApprovers?: unknown;
}

const isHandOver = (value: unknown): value is ApprovalHandOver =>
  (APPROVAL_HAND_OVERS as readonly unknown[]).includes(value);

/** The hand-over `input` states, `undefined` when it states none. A statement that cannot be read is refused. */
export function readHandOver(input: StatedHandOver): ApprovalHandOver | undefined {
  const { handOver, seenApprovers: seen, from } = input;
  if (seen != null && !(Array.isArray(seen) && seen.every((address) => typeof address === 'string'))) {
    throw new Error('VALIDATION_FAILED: `seenApprovers` must be a list of approver addresses');
  }
  if (seen != null && handOver !== 'whole_request') {
    throw new Error("VALIDATION_FAILED: `seenApprovers` is read only with `handOver: 'whole_request'`");
  }
  if (handOver == null) return undefined;
  if (!isHandOver(handOver)) {
    throw new Error(`VALIDATION_FAILED: \`handOver\` must be one of ${APPROVAL_HAND_OVERS.join(', ')}`);
  }
  if (from != null) {
    throw new Error('VALIDATION_FAILED: `handOver` and `from` both say what is handed over: send one of them');
  }
  return handOver;
}

/** Refuse a stated hand-over that no longer fits the slate. */
export function assertHandOverStillFits(
  input: StatedHandOver,
  now: { pending: readonly string[]; holdsPlace: boolean; mayOverride: boolean },
  render?: ApprovalSentenceRender,
): void {
  const stated = readHandOver(input);
  if (stated === undefined) return;
  if (stated === 'own_place') {
    if (!now.holdsPlace) throw reassignListChangedRefusal(render);
    return;
  }
  if (!now.mayOverride) {
    throw new Error('FORBIDDEN: only an administrator, or the system, may hand over a whole request');
  }
  const seen = input.seenApprovers == null ? undefined : new Set(input.seenApprovers as string[]);
  const waiting = new Set(now.pending);
  const sameList = !seen || (seen.size === waiting.size && [...seen].every((address) => waiting.has(address)));
  if (now.holdsPlace || !sameList) throw reassignListChangedRefusal(render);
}
