// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Whether a newer approval took the record from an older one: before the older
 * one opens a further request ({@link newerApprovalOnRecord}), and before its
 * flow goes on once it is over ({@link newerApprovalSinceOutcome}).
 * Both are asked of a status field that closes on `approved`, on `rejected` or
 * on both, and go by the outcomes the object closes on.
 *
 * The first question: the newer one was decided, and the record's status field
 * reads a closed value now.
 *
 * The rule: an approval does not open a further request, a later step or the
 * round after a resubmission, once a newer approval was decided on the record
 * and its outcome holds the status field in a closed value. A resubmission is
 * refused at its door, before anything is written, and the request can still
 * be recalled. A later step ends the run (`stopped-approval.ts`).
 *
 * "Newer" goes by the first request of each approval on the record (ADR-0019
 * R8). An approval's own first request is never judged by this rule: a new
 * approval opens on a closed record (ADR-0162 D5).
 *
 * {@link newerApprovalOnRecord} is the rule, and the one place it is asked:
 * by the doors that send a request on, and by a step before it opens. It takes
 * an approval by its runs and answers about the record, so a run can be judged
 * by it wherever it stands.
 *
 * The second question: the outcome of the older one was written on the record as
 * a closed value, and a newer approval has opened a request on the same field
 * since, whatever became of it. It reads approvals only, never what the record
 * holds. `flow-after-approval.ts` asks it as a run goes on from a pause. Where
 * the object closes on `rejected` and not on `approved`, and the older one was
 * approved, the first question is asked in its place.
 *
 * A leaf module: it imports nothing from `../approval-service.ts`.
 */

import { closedValuesOf } from '@objectstack/metadata-core';
import type { ApprovalSentenceRender } from '../admin-rescue-note.js';
import { approvalMessageKey, interpolate } from '../approval-notification-text.js';
import { enMessages } from '../translations/messages.js';
import { isMarked, saysOutcomeNotWritten, stampOf } from './between-steps.js';
import { approvalsBeside, statusFieldOf, type Beside } from './late-outcome.js';
import type { ApprovalEngine } from './options.js';
import { abandonedAmong, isOfAnotherApproval, type OverlapHost } from './overlapping-approvals.js';
import { parseJson } from './parse-json.js';
import { platformLines } from './platform-lines.js';
import { FLOW_STOPPED_KEY, OUTCOME_WRITTEN_KEY } from './status-mirror.js';

type Row = Record<string, any>;

const timeOf = (v: unknown): number => (v == null ? NaN : new Date(v as string).getTime());

/** The approval that is about to go on, and the record it is for. */
export interface ApprovalOnRecord {
  object: string;
  recordId: string;
  /** Its root run, where the engine names one. */
  rootRunId?: string | null;
  /** The run that goes on. */
  runId?: string | null;
  /** The status field the step mirrors onto. Where it names none, the approval's newest request that does is asked. */
  statusField?: string | null;
}

/** The newer approval that took the record. */
export interface NewerApproval {
  /** Its newest request. */
  request: string;
}

/** Whether the rules apply to a status field that closes on `closed`: where that is the outcome of an approval, `approved`, `rejected` or both. */
function ruleApplies(closed: readonly string[]): boolean {
  return closed.includes('approved') || closed.includes('rejected');
}

/** The status fields of `object` the rules apply to, each with what it closes on. A schema that cannot be read closes on nothing, as for the mirror. */
function fieldsJudged(engine: Pick<ApprovalEngine, 'getSchema'>, object: string): Map<string, readonly string[]> {
  let closed: ReturnType<typeof closedValuesOf>;
  try {
    closed = closedValuesOf(engine.getSchema?.(object));
  } catch { /* as above */ }
  return new Map([...(closed ?? [])].map(([field, values]) => [field, [...values]] as const).filter(([, values]) => ruleApplies(values)));
}

const first = (rows: unknown): Row | undefined => (Array.isArray(rows) ? (rows[0] as Row | undefined) : undefined);

/** Whether `a` was decided and is over, with an outcome `field` closes on that is on the record. `held` is what the field reads. */
function wasDecided(a: Beside, field: string, closed: readonly string[], held: readonly string[]): boolean {
  const status = String(a.newest.status);
  if (a.open || a.endedWithNoDecision || (status !== 'approved' && status !== 'rejected')) return false;
  if (!closed.includes(status) || statusFieldOf(a.newest) !== field) return false;
  // One that is marked still has to be judged: it is over where its outcome is on the record already.
  return !a.requests.some(isMarked) || held.includes(status);
}

/**
 * The newer approval that took the record from `own`, or `undefined` where
 * none did: the rule of this module. The field is read before the requests: an
 * outcome is on the record only after its request was decided, so a closed
 * value read here is one whose request the later read shows. A read that fails
 * is thrown: the caller chooses the safe side.
 */
export async function newerApprovalOnRecord(
  host: OverlapHost & { readonly engine: Pick<ApprovalEngine, 'find' | 'getSchema'> },
  own: ApprovalOnRecord,
): Promise<NewerApproval | undefined> {
  const { object, recordId, rootRunId, runId } = own;
  const runs = [...(rootRunId ? [{ root_run_id: rootRunId }] : []), ...(runId ? [{ flow_run_id: runId }] : [])];
  if (runs.length === 0) return undefined;
  const context = host.systemContext;
  const mine = { object_name: object, record_id: recordId, $or: runs };
  const judged = fieldsJudged(host.engine, object);
  let field = own.statusField || undefined;
  if (judged.size === 0 || (field && !judged.has(field))) return undefined;

  const firstRequest = first(await host.engine.find('sys_approval_request', {
    where: mine, fields: ['id', 'object_name', 'record_id', 'root_run_id', 'flow_run_id', 'created_at'],
    orderBy: [{ field: 'created_at', order: 'asc' }], limit: 1, context,
  }));
  if (!firstRequest) return undefined;
  if (!field) {
    const requests = await host.engine.find('sys_approval_request', {
      where: mine, fields: ['id', 'node_config_json', 'created_at'], orderBy: [{ field: 'created_at', order: 'desc' }], limit: 50, context,
    });
    field = (Array.isArray(requests) ? requests : []).map(statusFieldOf).find((name) => name);
  }
  const closed = field ? judged.get(field) : undefined;
  if (!field || !closed) return undefined;

  const value = first(await host.engine.find(object, { where: { id: recordId }, fields: ['id', field], limit: 1, context }))?.[field];
  const held = (Array.isArray(value) ? value : [value]).filter((v) => v != null).map(String);
  if (!held.some((v) => closed.includes(v))) return undefined;

  const { others, partial } = await approvalsBeside(host, firstRequest);
  const openedAt = timeOf(firstRequest.created_at);
  for (const a of [...others].reverse()) {
    if (!wasDecided(a, field, closed, held) || !(timeOf(a.requests[0].created_at) > openedAt)) continue;
    // Where the record has more requests than one read takes, its first one may be missing.
    if (partial && !(timeOf(await firstOpenedAt(host, a.requests[0])) > openedAt)) continue;
    return { request: String(a.newest.id) };
  }
  return undefined;
}

/** An approval that is over, by the runs that passed its steps. */
export interface ApprovalPassed {
  object: string;
  recordId: string;
  rootRunId?: string | null;
  runIds: readonly string[];
}

/**
 * The newer approval that opened a request on the status field since the
 * outcome of `own` was written on the record as a closed value, with the
 * latest request of `own`; `undefined` where none did. One that is open, not
 * judged yet, or whose outcome is not on the record is not asked about.
 *
 * Where the field closes on `rejected` and not on `approved`, and `own` was
 * approved: the newer approval that was rejected and holds the field in a
 * closed value now ({@link newerApprovalOnRecord}), whether the outcome of
 * `own` is on the record or not.
 *
 * Nothing is read on an object the rule does not apply to, one time for an
 * approval that is not over, and otherwise two times where no approval opened
 * since; the first question has its own reads on top of the one. A read that
 * fails is thrown.
 */
export async function newerApprovalSinceOutcome(
  host: OverlapHost & { readonly engine: Pick<ApprovalEngine, 'find' | 'getSchema'> },
  own: ApprovalPassed,
): Promise<{ latest: Row; newer: string } | undefined> {
  const judged = fieldsJudged(host.engine, own.object);
  if (judged.size === 0) return undefined;
  const on = { object_name: own.object, record_id: own.recordId };
  const context = host.systemContext;
  const requests: Row[] = await host.engine.find('sys_approval_request', {
    where: { ...on, $or: [...(own.rootRunId ? [{ root_run_id: own.rootRunId }] : []), { flow_run_id: { $in: [...own.runIds] } }] },
    orderBy: [{ field: 'created_at', order: 'desc' }], limit: 500, context,
  }) ?? [];
  const latest = requests[0];
  const outcome = String(latest?.status);
  const field = latest && statusFieldOf(latest);
  const closed = field ? judged.get(field) : undefined;
  if (!field || !closed || (outcome !== 'approved' && outcome !== 'rejected')) return undefined;
  // `approved` closes nothing here: what counts is a newer approval that was rejected.
  const byRejection = outcome === 'approved' && !closed.includes('approved');
  if (!byRejection && !closed.includes(outcome)) return undefined;
  const snapshot = parseJson<Row>(latest.node_config_json, {});
  // The mark of a stop that was noted is not one of an outcome still to be judged.
  if (requests.some((r) => r.status === 'pending' || (isMarked(r) && !(r === latest && snapshot[FLOW_STOPPED_KEY])))) return undefined;

  if (byRejection) {
    const newer = await newerApprovalOnRecord(host, {
      object: own.object, recordId: own.recordId, rootRunId: latest.root_run_id ?? own.rootRunId, runId: latest.flow_run_id, statusField: field,
    });
    return newer && { latest, newer: newer.request };
  }

  const later: Row[] = await host.engine.find('sys_approval_request', {
    where: { ...on, created_at: { $gte: snapshot[OUTCOME_WRITTEN_KEY]?.at ?? latest.completed_at } },
    fields: ['id', 'object_name', 'record_id', 'root_run_id', 'flow_run_id', 'created_at', 'node_config_json'],
    orderBy: [{ field: 'created_at', order: 'desc' }], limit: 500, context,
  }) ?? [];
  const others = later.filter((r) => isOfAnotherApproval(r, latest) && statusFieldOf(r) === field);
  if (others.length === 0) return undefined;
  // Those of them that had opened by then: an approval that is older opens a further request as well.
  const older: Row[] = await host.engine.find('sys_approval_request', {
    where: {
      ...on, created_at: { $lte: requests[requests.length - 1].created_at },
      $or: (['root_run_id', 'flow_run_id'] as const).map((key) => ({ [key]: { $in: [...new Set(others.map((r) => r[key]).filter(Boolean))] } })),
    },
    fields: ['id', 'root_run_id', 'flow_run_id'], limit: 500, context,
  }) ?? [];
  const newer = others.find((r) => older.every((o) => isOfAnotherApproval(o, r)));
  return newer && await outcomeWasWritten(host, latest) ? { latest, newer: String(newer.id) } : undefined;
}

/** Whether the outcome of `latest`, whose approval is over and judged, went on the record. */
async function outcomeWasWritten(host: OverlapHost, latest: Row): Promise<boolean> {
  if ((await abandonedAmong(host, [latest])).size > 0) return false;
  const lines = await platformLines(host, String(latest.id));
  // A refused write of an approval that is judged is made again until it lands.
  return !lines.some((line) => saysOutcomeNotWritten(line, String(latest.status), stampOf(latest) === undefined));
}

/** When the approval of `request` opened its first request on the record. */
async function firstOpenedAt(host: OverlapHost, request: Row): Promise<unknown> {
  return first(await host.engine.find('sys_approval_request', {
    where: {
      object_name: request.object_name, record_id: request.record_id,
      ...(request.root_run_id ? { root_run_id: request.root_run_id } : { flow_run_id: request.flow_run_id }),
    },
    fields: ['id', 'created_at'], orderBy: [{ field: 'created_at', order: 'asc' }], limit: 1, context: host.systemContext,
  }))?.created_at ?? request.created_at;
}

/** The refusal of a resubmission once a newer approval took the record, thrown before the door has written anything. */
export class NewerApprovalDecidedError extends Error {
  readonly userMessage: string;

  constructor(request: { object_name?: unknown; record_id?: unknown }, render?: ApprovalSentenceRender) {
    super(
      `INVALID_STATE: a newer approval was decided on ${String(request.object_name)}/${String(request.record_id)}, so this one opens no further `
      + 'request. Nothing was recorded. Recall the request to end its approval.',
    );
    this.name = 'NewerApprovalDecidedError';
    this.userMessage = (render ? render(approvalMessageKey('approvalResubmitRefusedNewerDecided'), {}) : undefined)
      ?? interpolate(enMessages.approvalResubmitRefusedNewerDecided, {});
  }
}
