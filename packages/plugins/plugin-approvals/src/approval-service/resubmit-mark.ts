// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#43129] The mark a resubmit holds on the request it answers
 * (`sys_approval_request.resubmitting_since`).
 *
 * A resubmit leaves the request `returned`, and the next round opens only once
 * the run has gone on. Between the two the row would read as if nobody had
 * answered it, so a second resubmit or a recall would be taken beside the
 * first. The resubmit's claim therefore writes the mark in the same conditional
 * update (`request-transition.ts`), and every door on a returned request
 * refuses a row that carries it with 409 `INVALID_STATE`.
 *
 * The mark comes off when the resubmit is over, whatever became of it. Where
 * the next round opened, that round supersedes the request (`superseded.ts`).
 * Where the resume stranded or was not made, the request can be resubmitted or
 * recalled as before. Where the flow went on without opening a round, where its
 * run waits decides, as before.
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

/** Refuse a returned request that a resubmit holds. */
export function refuseWhileResubmitted(raw: any, now: Date): void {
  if (raw.status !== 'returned' || raw.resubmitting_since == null) return;
  // A mark nobody can date refuses nothing: no later instant would end it.
  if (!(now.getTime() - new Date(raw.resubmitting_since).getTime() < RESUBMIT_MARK_HOLDS_MS)) return;
  throw new Error(
    'INVALID_STATE: this request is already being resubmitted. Reload it to see the new round. '
    + `If none has opened after ${RESUBMIT_MARK_HOLDS_MS / 60_000} minutes, resubmit or recall it again`,
  );
}

/** Do what follows a resubmit's claim, then take `mark` off again. */
export async function underResubmitMark<T>(
  host: TransitionHost, requestId: string, mark: string, work: () => Promise<T>,
): Promise<T> {
  try {
    return await work();
  } finally {
    await takeOff(host, requestId, mark);
  }
}

/**
 * Takes off this resubmit's own mark, and only while the request is still
 * `returned`. Never throws: the caller is owed the resubmit's own answer.
 */
async function takeOff(host: TransitionHost, requestId: string, mark: string): Promise<void> {
  try {
    await host.engine.update('sys_approval_request', { id: requestId, resubmitting_since: null }, {
      expect: { status: 'returned', resubmitting_since: mark }, context: host.systemContext,
    });
  } catch (err: any) {
    // Another action has moved the request since: the mark is no longer this one's.
    if (err?.code === 'CONCURRENT_UPDATE') return;
    host.logger?.warn?.(
      '[approvals] the mark of a finished resubmit could not be taken off: where no new round opened, the request '
      + `refuses a resubmit and a recall for ${RESUBMIT_MARK_HOLDS_MS / 60_000} minutes`, {
        request: requestId, resubmittingSince: mark, error: err?.message ?? String(err),
      },
    );
  }
}
