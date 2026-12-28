// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Whether the flow after an approval goes on from a pause, whatever kind of
 * pause it is and in whichever run it stands: the one that holds the approval,
 * one that called it, or one it calls.
 *
 * The rule (`newer-approval.ts`, {@link newerApprovalSinceOutcome}): once the
 * outcome of the approval was written on the record as a closed value, its flow
 * goes no further where a newer approval has opened a request on the same field
 * since. Where the object closes on `rejected` and not on `approved`, the flow
 * after an approval that was approved goes no further once a newer one was
 * rejected and holds the field in a closed value. The run is cancelled with the
 * runs that wait on it, a batch above it goes on, and it is told
 * (`stopped-approval.ts`).
 *
 * The engine asks before every resume of a run that passed an approval step on
 * the record, and before it consumed the pause (`judgeResume` of the approval
 * node, `approval-node.ts`). The pause of an approval's own step, and its
 * revise window, are not judged by the approval itself: a decision that moves
 * it is not on the record yet. The step of a run that was put back is.
 *
 * A read that fails is tried again, and then thrown: the engine leaves the run
 * parked, and the same resume can be made again.
 *
 * A leaf module: it imports nothing from `../approval-service.ts`.
 */

import { APPROVAL_NODE_TYPE, APPROVAL_REVISE_NODE_TYPE } from '@objectstack/spec/automation';
import { newerApprovalSinceOutcome, type ApprovalPassed } from './newer-approval.js';
import { FLOW_STOPPED_KEY } from './status-mirror.js';
import { noteStop, readAgain, settleStoppedApproval, wakeOf, type Stop, type StopHost } from './stopped-approval.js';

/** A run about to go on from its pause, as the engine asks about it, with its root run and the run that carries its record. */
export interface ResumingRun {
  runId: string;
  nodeId: string;
  nodeType: string;
  context: unknown;
  /** The approval steps passed in its tree, each with the run that passed it and the record it was on. */
  passed: ReadonlyArray<{ runId: string; object: string | null; recordId: string | null }>;
  rootRunId?: string | null;
  recordRunId?: string | null;
}

/**
 * The approvals `resuming` passed, one per record. A run can name no object of
 * its own, and its approval step then reads the one its record names: what
 * such a step was on is read off the requests its run opened.
 */
async function approvalsPassed(host: StopHost, resuming: ResumingRun): Promise<ApprovalPassed[]> {
  const approvals = new Map<string, ApprovalPassed & { runIds: string[] }>();
  const add = (runId: string, object: string, recordId: string): void => {
    const key = JSON.stringify([object, recordId]);
    const one = approvals.get(key) ?? { object, recordId, rootRunId: resuming.rootRunId, runIds: [] };
    if (!one.runIds.includes(runId)) one.runIds.push(runId);
    approvals.set(key, one);
  };
  const unnamed: string[] = [];
  for (const { runId, object, recordId } of resuming.passed) {
    if (object && recordId) add(runId, object, recordId);
    else unnamed.push(runId);
  }
  if (unnamed.length > 0) {
    const opened = await readAgain(() => host.engine.find('sys_approval_request', {
      where: { flow_run_id: { $in: unnamed } }, fields: ['id', 'flow_run_id', 'object_name', 'record_id'], limit: 500, context: host.systemContext,
    }));
    for (const r of opened ?? []) add(String(r.flow_run_id), String(r.object_name), String(r.record_id));
  }
  return [...approvals.values()];
}

/** Whether `approval` is on the record `resuming` is on. */
function onItsRecord(approval: ApprovalPassed, resuming: ResumingRun): boolean {
  const own = resuming.context as { object?: unknown; record?: { id?: unknown; object_name?: unknown } } | undefined;
  return approval.object === (own?.object ?? own?.record?.object_name) && approval.recordId === String(own?.record?.id);
}

/**
 * Answer why `resuming` goes no further, once its run is cancelled; `undefined`
 * where it goes on. `putBack`: the run stands at a step that was decided
 * before, put back by an operator.
 */
export async function judgeResumingFlow(host: StopHost, resuming: ResumingRun, putBack: boolean): Promise<{ ended: string } | undefined> {
  const { runId, nodeId, nodeType } = resuming;
  const atOwnStep = !putBack && (nodeType === APPROVAL_NODE_TYPE || nodeType === APPROVAL_REVISE_NODE_TYPE);
  for (const approval of await approvalsPassed(host, resuming)) {
    if (atOwnStep && onItsRecord(approval, resuming)) continue;
    const row = await readAgain(async () => {
      const found = await newerApprovalSinceOutcome(host, approval);
      if (!found) return undefined;
      const { latest, newer } = found;
      const at = host.clock.now().toISOString();
      const wake = wakeOf(resuming.context);
      const recordRun = latest.record_run_id ?? (onItsRecord(approval, resuming) ? resuming.recordRunId : undefined);
      const stop: Stop = {
        at, run: runId, node: nodeId, newer,
        ...(recordRun ? { recordRun: String(recordRun) } : {}), ...(Object.keys(wake).length > 0 ? { wake } : {}),
      };
      await noteStop(host, latest, FLOW_STOPPED_KEY, () => ({ ...stop }), at);
      return (await host.engine.find('sys_approval_request', { where: { id: latest.id }, limit: 1, context: host.systemContext }))[0];
    });
    if (!row) continue;

    let failure: unknown;
    const answer = await settleStoppedApproval(host, row, [row], undefined, resuming.context).catch((err) => { failure = err; return 'undetermined' as const; });
    if (answer === 'judged') continue;
    if (answer !== 'ended') {
      if ((await host.automation?.suspensionOf?.(runId))?.nodeId === nodeId) {
        throw failure ?? new Error(`the run '${runId}' of an approval that a newer one replaced could not be cancelled`);
      }
      // Another process took the run meanwhile: the claim of this resume says so.
      if (!failure) continue;
      // Cancelled, and not told yet: the marks stand, and the reconciler tells.
      host.logger?.warn?.('[approvals] the flow after an approval was stopped, but that could not be told yet; the reconciler tells it', {
        request: row.id, run: runId, error: (failure as { message?: unknown })?.message ?? String(failure),
      });
    }
    return { ended: `the flow after the approval of request '${String(row.id)}' did not go on, because a newer approval was opened on the record` };
  }
  return undefined;
}
