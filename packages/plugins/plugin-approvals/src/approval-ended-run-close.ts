// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#39032] Close the approval request whose run the automation engine ended
 * without a decision: it failed the run (a branch or region refusal, a
 * descendant failing under it) or cancelled it (`cancelRun`, or the child run
 * such a refusal cancels). Called by the approval node's
 * `onSuspensionReleased`, at the moment the engine releases the pause, so no
 * request is left `pending` whose decision can never resume its run (the
 * invariant of #38876).
 *
 * The request is closed exactly as the dead-run sweep closes it
 * (`ApprovalService.abandonForDeadRun`): `recalled`, an audit row that names
 * the run and how it ended and records nobody, the approver index emptied, the
 * record's approval field put back, the earlier marks cleared. The sweep stays
 * the recovery for a run that dies where no release is told (a process crash).
 *
 * Nothing is written, and the answer says why, where the request is not this
 * pause's:
 *  - `none`: no such request;
 *  - `other-run`: another run opened it;
 *  - `closed`: it is no longer `pending` — a decision, a recall or a cancel
 *    wrote its end before the run's, and that act owns it;
 *  - `moved`: another action moved it after this read it, and owns what
 *    follows; one that is still open is read again by the next sweep.
 *
 * [#40803] The revise window's pause has its own close,
 * {@link closeReturnedRequestForEndedRun}: a send-back consumed the approval
 * step's pause, so a run that ends in the window releases the revise node's.
 */

/** What {@link closeRequestForEndedRun} did, or why it wrote nothing. */
export type EndedRunCloseAnswer = 'closed-now' | 'closed' | 'moved' | 'other-run' | 'none';

/** How the engine ended the run: the release reasons that are not a decision's resume. */
export type EndedRunStatus = 'failed' | 'cancelled';

/** The service's reads and writes the close needs, handed in by `ApprovalService.closeForEndedRun`. */
export interface EndedRunCloseHost {
  /** The request row with this id, read as the system; `undefined` when there is none. */
  readRequest(requestId: string): Promise<any | undefined>;
  /** The dead-run sweep's close of one pending request (`ApprovalService.abandonForDeadRun`); whether it closed it. */
  abandonForDeadRun(raw: any, runId: string, runStatus: string): Promise<boolean>;
}

/** What {@link closeReturnedRequestForEndedRun} needs beside the close: the run's newest request. */
export interface EndedReviseWindowHost {
  /** The newest request `runId` opened, read as the system; `undefined` when there is none. */
  readLatestRequestOfRun(runId: string): Promise<any | undefined>;
  /** The dead-run sweep's close (`ApprovalService.abandonForDeadRun`); whether it closed the request. */
  abandonForDeadRun(raw: any, runId: string, runStatus: string): Promise<boolean>;
}

export async function closeRequestForEndedRun(
  host: EndedRunCloseHost,
  input: { requestId: string; runId: string; runStatus: EndedRunStatus },
): Promise<EndedRunCloseAnswer> {
  const raw = await host.readRequest(input.requestId);
  if (!raw) return 'none';
  if (String(raw.flow_run_id ?? '') !== input.runId) return 'other-run';
  if (raw.status !== 'pending') return 'closed';
  return await host.abandonForDeadRun(raw, input.runId, input.runStatus) ? 'closed-now' : 'moved';
}

/**
 * [#40803] Close the request a send-back left `returned` when the engine
 * fails or cancels its run while the run stands in the revise window
 * (ADR-0044). Called by the revise node's `onSuspensionReleased`. The pause
 * carries no request id (its correlation names the node), so the request is
 * the run's newest: the one the send-back returned, since a resubmit consumes
 * the pause before it opens the next round. It is closed exactly as the
 * dead-run sweep closes a request of a dead run, and as the sweep's own
 * revise-window arm closes it where no release is told: the record put back,
 * save what another approval that opened on it since holds ([#43144]).
 *
 * Nothing is written, and the answer says why, where:
 *  - `none`: the run opened no request;
 *  - `closed`: its newest request is no longer `returned` — a recall from the
 *    window writes `recalled` before it cancels the run, and that act owns it;
 *  - `moved`: another action moved it after this read it.
 */
export async function closeReturnedRequestForEndedRun(
  host: EndedReviseWindowHost,
  input: { runId: string; runStatus: EndedRunStatus },
): Promise<Exclude<EndedRunCloseAnswer, 'other-run'>> {
  const raw = await host.readLatestRequestOfRun(input.runId);
  if (!raw) return 'none';
  if (raw.status !== 'returned') return 'closed';
  return await host.abandonForDeadRun(raw, input.runId, input.runStatus) ? 'closed-now' : 'moved';
}
