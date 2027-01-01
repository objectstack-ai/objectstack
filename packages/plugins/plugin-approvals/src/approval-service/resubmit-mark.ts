// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#43129] The mark a resubmit leaves on the request it answers
 * (`sys_approval_request.resubmitted_at`).
 *
 * A resubmit leaves the request `returned`, and the next round opens only once
 * the run has gone on. Between the two the row would read as if nobody had
 * answered it, so a second resubmit or a recall would be taken beside the
 * first. The resubmit's claim therefore writes the mark in the same conditional
 * update (`request-transition.ts`), and every door on a returned request
 * refuses a row that carries it with 409 `INVALID_STATE`.
 *
 * The mark stays once the run went on. It is taken off where the run did not:
 * the action could not be recorded, or the resume stranded or was not made.
 * The request can then be resubmitted or recalled as before.
 *
 * A process that ends between the claim and the resume takes nothing off. So
 * the mark refuses for {@link RESUBMIT_MARK_HOLDS_MS} only; after that the
 * doors take the request again, each still claiming it on the mark it read.
 */

import type { TransitionHost } from './request-transition.js';

/**
 * How long a mark refuses the other doors. Ten minutes: far past the writes
 * between a resubmit's claim and its resume, and short enough that a submitter
 * whose resubmit was cut off can send it again in the same sitting.
 */
export const RESUBMIT_MARK_HOLDS_MS = 10 * 60 * 1000;

/** Refuse a returned request that a resubmit has already taken. */
export function refuseResubmitted(raw: any, now: Date): void {
  if (raw.status !== 'returned' || raw.resubmitted_at == null) return;
  // A mark nobody can date refuses nothing: no later instant would end it.
  if (!(now.getTime() - new Date(raw.resubmitted_at).getTime() < RESUBMIT_MARK_HOLDS_MS)) return;
  throw new Error(
    'INVALID_STATE: this request was already resubmitted. Reload it to see the new round. '
    + `If none has opened ${RESUBMIT_MARK_HOLDS_MS / 60_000} minutes after the resubmit, resubmit or recall it again`,
  );
}

/**
 * Do what follows a resubmit's claim, and take `mark` off again unless the run
 * went on. Only this resubmit's own mark is taken off, and only while the
 * request is still `returned`.
 */
export async function underResubmitMark<T extends { resumed: boolean }>(
  host: TransitionHost, requestId: string, mark: string, work: () => Promise<T>,
): Promise<T> {
  let wentOn = false;
  try {
    const outcome = await work();
    wentOn = outcome.resumed;
    return outcome;
  } finally {
    if (!wentOn) await takeOff(host, requestId, mark);
  }
}

/** Never throws: the caller is owed the resubmit's own answer. */
async function takeOff(host: TransitionHost, requestId: string, mark: string): Promise<void> {
  try {
    await host.engine.update('sys_approval_request', { id: requestId, resubmitted_at: null }, {
      expect: { status: 'returned', resubmitted_at: mark }, context: host.systemContext,
    });
  } catch (err: any) {
    // Another action has moved the request since: the mark is no longer this one's.
    if (err?.code === 'CONCURRENT_UPDATE') return;
    host.logger?.warn?.(
      `[approvals] a resubmit did not go on and its mark could not be taken off: for ${RESUBMIT_MARK_HOLDS_MS / 60_000} minutes `
      + 'after it the request refuses a resubmit and a recall', {
        request: requestId, resubmittedAt: mark, error: err?.message ?? String(err),
      },
    );
  }
}
