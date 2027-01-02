// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#42744] The claim every door takes before it moves an approval request.
 *
 * A door reads the request, judges the caller, and writes. Two doors that read
 * the same `pending` row both pass the judgement, so the write itself has to
 * settle which of them moved the request. Each door's FIRST durable write is
 * therefore a conditional update of the request: it lands only while the row
 * still reads what the door judged. One door lands it; the other has written
 * nothing, and is refused with 409 `INVALID_STATE`.
 *
 * Everything else a door writes comes after its claim: the action row, the
 * approver index, the status mirror, the restored values, the resume.
 *
 * The condition is the engine's own by-id precondition (`expect`, ADR-0142
 * D4), whose lost write answers `CONCURRENT_UPDATE`.
 */

import type { ApprovalEngine, ApprovalServiceOptions } from './options.js';

type Logger = ApprovalServiceOptions['logger'];

/** What the claim reads and writes through. */
export interface TransitionHost {
  engine: ApprovalEngine;
  logger?: Logger;
  /** The system context the service writes its own rows with. */
  systemContext: unknown;
}

/** What a request's id starts with (`uid`). */
export const REQUEST_ID_PREFIX = 'areq';

/**
 * How many times one call starts its door again. A door starts again only when
 * its claim lost while the request is STILL `pending`: another door moved the
 * slate (a co-signer's vote, a reassignment) and the caller may still act. Each
 * restart answers one such move that landed, and votes only shrink the slate,
 * so a call that loses this often is racing reassignments; it is refused
 * rather than held.
 */
export const CLAIM_ATTEMPTS = 5;

/** A claim that did not land. Thrown before the door has written anything. */
export class LostTransitionClaim extends Error {
  constructor(public readonly requestId: string) {
    super(`the claim on approval request ${requestId} did not land`);
    this.name = 'LostTransitionClaim';
  }
}

/** A claim that landed, and how to take it back. */
export interface TransitionClaim {
  request: any;
  patch: Record<string, unknown>;
}

/** What a claim on `raw` expects the row to read still. */
function expectationOf(raw: any): Record<string, unknown> {
  // A returned request keeps its status through a resubmit, so its stamp and
  // the resubmit's mark (`resubmit-mark.ts`) tell the second of two calls
  // apart; every claim moves the stamp.
  return raw.status === 'returned'
    ? { status: 'returned', updated_at: raw.updated_at ?? null, resubmitting_since: raw.resubmitting_since ?? null }
    : { status: raw.status, pending_approvers: raw.pending_approvers ?? null };
}

/**
 * Write `change` on the request as `raw` read it, or throw
 * {@link LostTransitionClaim} with nothing written.
 */
export async function claimTransition(
  host: TransitionHost,
  raw: any,
  change: Record<string, unknown>,
): Promise<TransitionClaim> {
  let patch = change;
  // [#47919] A request that stops waiting no longer waits for its submitter's
  // answer either, whichever door ends it. Cleared without looking at `raw`: a
  // question can have landed since it was read.
  const ends = raw.status === 'pending' && change.status !== undefined && change.status !== 'pending';
  if (ends) patch = { ...patch, info_requested_at: null };
  // [#43129] A claim that moves a request on from a resubmit that was cut off ends its mark.
  if (raw.resubmitting_since != null && patch.resubmitting_since === undefined) patch = { ...patch, resubmitting_since: null };
  try {
    await host.engine.update('sys_approval_request', { id: raw.id, ...patch }, {
      expect: expectationOf(raw), context: host.systemContext,
    });
  } catch (err: any) {
    // The engine's answer to a by-id write whose `expect` matched no row.
    if (err?.code === 'CONCURRENT_UPDATE') throw new LostTransitionClaim(String(raw.id));
    throw err;
  }
  return { request: raw, patch };
}

/**
 * Write the action row of a claim that landed. A claim whose action cannot be
 * recorded is taken back, so that no request stands decided with nobody on its
 * trail, and the failure is thrown. Where the claim cannot be taken back
 * either, the trail is incomplete: it is told at `error`, with what is needed
 * to complete it.
 */
export async function recordClaimedAction(
  host: TransitionHost,
  claim: TransitionClaim,
  action: { kind: string; actorId: string | null },
  write: () => Promise<unknown>,
): Promise<void> {
  try {
    await write();
  } catch (err: any) {
    const { request, patch } = claim;
    const before: Record<string, unknown> = {};
    for (const column of Object.keys(patch)) before[column] = request[column] ?? null;
    // A resubmit's claim moves only the stamp and its mark, which its door takes off (`underResubmitMark`).
    if (patch.status === undefined && patch.pending_approvers === undefined) throw err;
    try {
      await host.engine.update('sys_approval_request', { id: request.id, ...before }, {
        expect: {
          status: patch.status ?? request.status,
          pending_approvers: patch.pending_approvers === undefined
            ? request.pending_approvers ?? null : patch.pending_approvers,
        },
        // The row reads as it did before the claim, its `updated_at` included.
        context: { ...(host.systemContext as object), preserveAudit: true },
      });
    } catch (undo: any) {
      host.logger?.error?.(
        `[approvals] request ${request.id} was moved by '${action.kind}' but the action was not recorded, and the `
        + 'move could not be taken back: the request reads the outcome and its timeline does not say who made it. '
        + 'Add the missing action row from this record.',
        undefined,
        {
          request: String(request.id), action: action.kind, actor: action.actorId,
          from: request.status, to: patch.status ?? request.status,
          error: err?.message ?? String(err), undoError: undo?.message ?? String(undo),
        },
      );
    }
    throw err;
  }
}

/**
 * Run one door until its claim lands or it is refused. A lost claim is answered
 * from the row as it reads now: a request that left its state refuses the call
 * with 409 `INVALID_STATE`; one that was deleted meanwhile answers 404
 * `REQUEST_NOT_FOUND`, as a call that comes later does; one that is still
 * `pending` had only its slate moved, so the door starts again from its own
 * read and judges the caller anew, at most {@link CLAIM_ATTEMPTS} times. A
 * `returned` request is never tried again: its status does not say whether the
 * other call was a resubmit.
 */
async function untilClaimed<T>(host: TransitionHost, door: () => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await door();
    } catch (err) {
      if (!(err instanceof LostTransitionClaim)) throw err;
      const status = await statusOf(host, err.requestId);
      if (status === undefined) throw new Error(`REQUEST_NOT_FOUND: ${err.requestId}`);
      if (status === 'pending' && attempt < CLAIM_ATTEMPTS) continue;
      throw new Error(
        status === 'pending' || status === 'returned'
          ? 'INVALID_STATE: another action on this request was recorded first. Reload it and try again'
          : `INVALID_STATE: request is ${status}`,
      );
    }
  }
}

/** `door` run under {@link untilClaimed}, with its own signature. */
export function retriedDoor<Args extends unknown[], Result>(
  host: TransitionHost, door: (...args: Args) => Promise<Result>,
): (...args: Args) => Promise<Result> {
  return (...args) => untilClaimed(host, () => door(...args));
}

/** The request's status as stored now; `undefined` when it is no longer there. */
async function statusOf(host: TransitionHost, requestId: string): Promise<string | undefined> {
  const rows = await host.engine.find('sys_approval_request', {
    where: { id: requestId }, fields: ['id', 'status'], limit: 1, context: host.systemContext,
  });
  const row = Array.isArray(rows) ? rows[0] : undefined;
  return row ? String(row.status) : undefined;
}
