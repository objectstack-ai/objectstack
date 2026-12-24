// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * How an approval ends at a step that opens no further request, because a
 * newer approval took the record (`newer-approval.ts` is the rule).
 *
 *  1. **At the step** ({@link stopBeforeOpening}), before anything of the
 *     request is written: the approval is noted as abandoned on its latest
 *     request, with where its run stands, and that request takes the mark the
 *     reconciler reads. The step then parks its run under {@link stopCorrelationOf},
 *     a pause no door resumes, so that no edge of the step is followed: no
 *     `reject` branch, no `fault` edge.
 *  2. **Once the run is parked** ({@link settleStoppedApproval}), by the door
 *     that moved it, or by the reconciler where none did: the values this
 *     approval changed are put back, the run is cancelled with the runs that
 *     wait on it, a batch above them goes on, the request says why, its
 *     submitter and the organization's administrators are told, and the marks go.
 *
 * Each part of the second step can be made again: the put-back is noted, a
 * cancelled run is not parked, the line has an id of its own, and the notice
 * has one key. The marks go last, so what a process left is finished by the
 * next judgement.
 *
 * The status field is not written: it is the newer approval's. The values go
 * back as where any approval ends without approving (ADR-0019 R1, R8), so what
 * the last approved approval approved stays.
 *
 * A read that fails at the step is tried again, and then the step fails and
 * opens nothing: a request is never opened over a closed record because a read
 * failed. The failure goes along no `fault` edge ({@link StepNotJudgedError}).
 *
 * A leaf module: it imports nothing from `../approval-service.ts`.
 */

import type { ExecutionContext } from '@objectstack/spec/kernel';
import type { ApprovalRuns } from './approval-runs.js';
import { deletionDelegationOf, type DeletionWake } from './decision-delegation.js';
import { newerApprovalOnRecord, type ApprovalOnRecord, type NewerApproval } from './newer-approval.js';
import type { ApprovalClock, ApprovalEngine, ApprovalResumeSurface, ApprovalServiceOptions } from './options.js';
import { parseJson } from './parse-json.js';
import { claimTransition, LostTransitionClaim, recordClaimedAction, type TransitionHost } from './request-transition.js';
import { TERMINAL_RUN_STATUSES } from './run-liveness.js';
import { ABANDONED_KEY } from './status-mirror.js';

type Row = Record<string, any>;
type Note = Record<string, unknown>;

/** How long the step waits before each further try of a read that failed. */
const READ_RETRY_MS = [50, 200] as const;

/** Why the approval ended, as its note, its line and the log say it. */
const whyStopped = (newerRequest: string) => `a newer approval was decided on the record (request '${newerRequest}').`;
const LEFT = 'The status of the record was left as it is. What the flow already did stays done.';

/** What the abandoned note of a stopped approval keeps of the stop, beside its reason. */
interface Stop {
  /** When it was. The note itself can be an older one: an opening that failed before leaves one too. */
  at: string;
  /** The run of the step. */
  run: string;
  /** The run that carries the record. */
  recordRun?: string;
  /** The newest request of the newer approval. */
  newer: string;
  /** The delegation that moved the run to the step: a batch above it is woken bounded as that one. */
  wake?: DeletionWake;
}

/** The correlation a run is parked under at a step that opened no request. It is no request's id. */
const stopCorrelationOf = (requestId: string) => `approval-stopped:${requestId}`;

/** Thrown by an opening that opens no request: the step parks its run under `correlation`. */
export class ApprovalStoppedError extends Error {
  readonly correlation: string;

  constructor(readonly requestId: string, newer: NewerApproval) {
    super(`INVALID_STATE: this approval opens no further request: ${whyStopped(newer.request)}`);
    this.name = 'ApprovalStoppedError';
    this.correlation = stopCorrelationOf(requestId);
  }
}

/** Thrown by an opening that could not tell whether the approval goes on. A guard: no `fault` edge handles it. */
export class StepNotJudgedError extends Error {
  readonly errorClass = 'guard' as const;

  constructor(object: string, recordId: string, cause: unknown) {
    super(
      `whether a newer approval was decided on ${object}/${recordId} could not be read, so no request was opened: `
      + String((cause as { message?: unknown } | undefined)?.message ?? cause),
    );
    this.name = 'StepNotJudgedError';
  }
}

/** What the two steps need of the service. */
export interface StopHost {
  readonly engine: ApprovalEngine;
  readonly systemContext: ExecutionContext;
  readonly logger?: ApprovalServiceOptions['logger'];
  readonly clock: ApprovalClock;
  readonly transitions: TransitionHost;
  readonly runs: Pick<ApprovalRuns, 'cancelRunsOfVoidedRequest'>;
  readonly automation?: ApprovalResumeSurface;
  /** Write the abandoned note of `request`, and `patch` with it. `false` where its snapshot kept changing. */
  note(request: Row, change: (note: Note | undefined) => Note | undefined, patch?: Row): Promise<boolean>;
  /** The timeline row of `request`. */
  actionRow(request: Row, action: Row): Promise<Row>;
  clearApprovers(request: Row, now: string): Promise<void>;
  /** Put back the values the approval of `request` changed, as at any end without approving. A request that was put back is left. */
  putBackValues(request: Row): Promise<void>;
  /** Tell the submitter and the administrators, once per request. */
  tell(request: Row): Promise<void>;
  clearMarks(requests: readonly Row[]): Promise<void>;
}

/**
 * Ask, before a step opens its request, whether its approval goes on. Returns
 * where it does. Throws {@link ApprovalStoppedError} where a newer approval
 * took the record, once the stop is noted, and {@link StepNotJudgedError}
 * where that cannot be told or noted.
 */
export async function stopBeforeOpening(host: StopHost, own: ApprovalOnRecord & { recordRunId?: string | null }, context: unknown): Promise<void> {
  const { object, recordId, rootRunId, runId } = own;
  for (let attempt = 0; ; attempt++) {
    try {
      const newer = await newerApprovalOnRecord(host, own);
      if (!newer) return;
      const rows = await host.engine.find('sys_approval_request', {
        where: {
          object_name: object, record_id: recordId,
          $or: [...(rootRunId ? [{ root_run_id: rootRunId }] : []), ...(runId ? [{ flow_run_id: runId }] : [])],
        },
        orderBy: [{ field: 'created_at', order: 'desc' }], limit: 1, context: host.systemContext,
      });
      const latest = rows[0] as Row;
      const at = host.clock.now().toISOString();
      const wake = wakeOf(context);
      const stop: Stop = {
        at, run: String(runId), newer: newer.request,
        ...(own.recordRunId ? { recordRun: own.recordRunId } : {}), ...(Object.keys(wake).length > 0 ? { wake } : {}),
      };
      // Without `put_back_at` an older outcome waits until the values were put back.
      const noted = await host.note(latest, (note) => ({
        at, reason: whyStopped(newer.request), status: LEFT, ...note, stopped: stop,
      }), { unjudged_since: at });
      if (!noted) throw new Error(`the note on request '${String(latest.id)}' could not be written: its row kept changing`);
      throw new ApprovalStoppedError(String(latest.id), newer);
    } catch (err) {
      if (err instanceof ApprovalStoppedError) throw err;
      if (attempt >= READ_RETRY_MS.length) throw new StepNotJudgedError(object, recordId, err);
      await new Promise((resolve) => setTimeout(resolve, READ_RETRY_MS[attempt]));
    }
  }
}

/** The delegation the segment that reached the step runs as; `{}` where a person or the system moved it there. */
function wakeOf(context: unknown): DeletionWake {
  const segment = context as (ExecutionContext & { onBehalfOf?: { userId?: string } }) | undefined;
  return deletionDelegationOf(segment && { ...segment, userId: segment.userId ?? segment.onBehalfOf?.userId } as ExecutionContext);
}

/** The abandoned note on `request`. */
const abandonedNoteOf = (request: Row | undefined) =>
  parseJson<Row>(request?.node_config_json, {})?.[ABANDONED_KEY] as { stopped?: Stop; put_back_at?: string } | undefined;

/** The stop noted on `request`; `undefined` where its approval was not stopped. */
function stopNotedOn(request: Row | undefined): Stop | undefined {
  const note = abandonedNoteOf(request);
  return typeof note?.stopped?.run === 'string' ? note.stopped : undefined;
}

/** Whether `request` says that its approval was stopped. */
export const isStopped = (request: Row | undefined): boolean => stopNotedOn(request) !== undefined;

/**
 * End the approval whose latest request is `latest`, stopped at a step.
 * `marked` are its requests that carry a mark. Answers `false`, with the marks
 * left, where the run is still on its way to its pause, could not be cancelled,
 * or another action moved the request: the next judgement goes on from there.
 * Past `ageBoundMs` a run that never parked is taken as lost with its process.
 * A read that fails is thrown, and leaves the marks too.
 */
export async function settleStoppedApproval(host: StopHost, latest: Row, marked: readonly Row[], ageBoundMs?: number): Promise<boolean> {
  const stop = stopNotedOn(latest)!;
  const id = String(latest.id);
  const now = host.clock.now();
  const aged = ageBoundMs !== undefined && !(now.getTime() - new Date(stop.at).getTime() < ageBoundMs);
  const parked = await runsParked(host.automation, stop, stopCorrelationOf(id));
  if (parked === 'on_the_way' && !aged) return false;

  const why = whyStopped(stop.newer);
  const line = { id: `aact_stopped_${id}`, request_id: id, organization_id: latest.organization_id ?? null, step_index: 0,
    step_name: latest.flow_node_id ?? latest.current_step ?? null, actor_id: null, comment: `The approval did not go on: ${why} ${LEFT}`,
    created_at: now.toISOString() };
  const write = async (action: 'comment' | 'recall') =>
    host.engine.insert('sys_approval_action', await host.actionRow(latest, { ...line, action }), { context: host.systemContext });
  if (latest.status === 'returned') {
    // Submitted again, and no request follows it: it is closed here, as nobody's act.
    const stamp = now.toISOString();
    try {
      const claim = await claimTransition(host.transitions, latest, {
        status: 'recalled', pending_approvers: null, pending_approver_labels: null, completed_at: stamp, updated_at: stamp,
      });
      await recordClaimedAction(host.transitions, claim, { kind: 'recall', actorId: null }, () => write('recall'));
    } catch (err) {
      if (err instanceof LostTransitionClaim) return false;
      throw err;
    }
    await host.clearApprovers(latest, stamp);
  }

  if (abandonedNoteOf(latest)?.put_back_at == null) {
    await host.putBackValues(latest);
    if (!(await host.note(latest, (note) => (note?.put_back_at != null ? undefined : { ...note, put_back_at: host.clock.now().toISOString() })))) return false;
  }
  if (parked !== 'ended') {
    const { left } = await host.runs.cancelRunsOfVoidedRequest(id, stop.run, stop.recordRun, stop.wake, { newerRequest: stop.newer });
    if (left.length > 0 || await host.automation?.suspensionOf?.(stop.run)) return false;
  }
  if (!(await hasLine(host, line.id))) {
    try {
      await write('comment');
    } catch (err) {
      // Another process wrote it meanwhile.
      if (!(await hasLine(host, line.id))) throw err;
    }
  }
  await host.tell(latest);
  await host.clearMarks(marked);
  host.logger?.info?.(
    `[approvals] the approval of ${String(latest.object_name)}/${String(latest.record_id)} did not go on: ${why} Its run was cancelled; the status of the record was not written.`,
    { request: id, run: stop.run, newer: stop.newer },
  );
  return true;
}

const hasLine = async (host: StopHost, id: string): Promise<boolean> =>
  (await host.engine.find('sys_approval_action', { where: { id }, fields: ['id'], limit: 1, context: host.systemContext })).length > 0;

/**
 * Where the runs of a stopped approval are: `parked`, from the one that carries
 * the record down to the one at the step, and the batch above them; `ended`; or
 * still `on_the_way`, as a run is until it wrote its pause.
 */
async function runsParked(automation: ApprovalResumeSurface | undefined, stop: Stop, correlation: string): Promise<'parked' | 'ended' | 'on_the_way'> {
  if (typeof automation?.suspensionOf !== 'function') return 'parked';
  const at = await automation.suspensionOf(stop.run);
  const nested = stop.recordRun !== undefined && stop.recordRun !== stop.run;
  if (!at) {
    const status = (await automation.getRun?.(stop.run, { strict: true }))?.status;
    if (status === undefined || !TERMINAL_RUN_STATUSES.has(String(status))) return 'on_the_way';
    // Cancelled by a process that stopped before the runs above it were.
    return nested && await automation.suspensionOf(stop.recordRun!) ? 'parked' : 'ended';
  }
  // Another pause than the step's: nothing here is this approval's to cancel.
  if (at.correlation !== correlation) return 'ended';
  const top = nested ? await automation.suspensionOf(stop.recordRun!) : at;
  if (!top) return 'on_the_way';
  return top.parentRunId && !(await automation.suspensionOf(top.parentRunId)) ? 'on_the_way' : 'parked';
}
