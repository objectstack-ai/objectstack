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
 *    wrote its end before the run's, and that act owns it.
 */

/** What {@link closeRequestForEndedRun} did, or why it wrote nothing. */
export type EndedRunCloseAnswer = 'closed-now' | 'closed' | 'other-run' | 'none';

/** How the engine ended the run: the release reasons that are not a decision's resume. */
export type EndedRunStatus = 'failed' | 'cancelled';

/** The service's reads and writes the close needs, handed in by `ApprovalService.closeForEndedRun`. */
export interface EndedRunCloseHost {
  /** The request row with this id, read as the system; `undefined` when there is none. */
  readRequest(requestId: string): Promise<any | undefined>;
  /** The dead-run sweep's close of one pending request (`ApprovalService.abandonForDeadRun`). */
  abandonForDeadRun(raw: any, runId: string, runStatus: string): Promise<void>;
}

export async function closeRequestForEndedRun(
  host: EndedRunCloseHost,
  input: { requestId: string; runId: string; runStatus: EndedRunStatus },
): Promise<EndedRunCloseAnswer> {
  const raw = await host.readRequest(input.requestId);
  if (!raw) return 'none';
  if (String(raw.flow_run_id ?? '') !== input.runId) return 'other-run';
  if (raw.status !== 'pending') return 'closed';
  await host.abandonForDeadRun(raw, input.runId, input.runStatus);
  return 'closed-now';
}
