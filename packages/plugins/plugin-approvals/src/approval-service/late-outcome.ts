// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * What stands beside an approval as its outcome lands, where more than one ran
 * on the record: whether a newer approval is still undecided, whose the status
 * field is, whether the record still holds what the approval approved, and
 * what the record read before it was submitted.
 *
 * The rule: an outcome waits until every newer approval on the record has
 * ended. One that ended with no decision (recalled, cancelled, abandoned)
 * leaves nothing behind it and does not count. One that was decided keeps the
 * status field and the values it approved.
 *
 * A leaf module: it imports nothing from `../approval-service.ts`.
 */

import type { ApprovalNodeConfig } from '@objectstack/spec/automation';
import { isMarked } from './between-steps.js';
import { carriedPriorValues, storedHeldReadings } from './held-readings-store.js';
import { HELD_READINGS_COLUMN } from '../payload-redaction-middleware.js';
import { abandonedAmong, approvalKeyOf, hasOpenRequest, isOfAnotherApproval, type OverlapHost } from './overlapping-approvals.js';
import { parseJson } from './parse-json.js';
import { fieldTypesOf, sameFieldValue } from './stored-value-equality.js';

/** How many requests of one record are read (the newest). */
const RECORD_SCAN_LIMIT = 500;

type Row = Record<string, any>;

const timeOf = (v: unknown): number => (v == null ? NaN : new Date(v as string).getTime());
const statusFieldOf = (r: Row) => parseJson<ApprovalNodeConfig>(r.node_config_json, { approvers: [] } as any).approvalStatusField;
const ENDED_WITH_NO_DECISION: ReadonlySet<unknown> = new Set(['recalled', 'cancelled']);

/** What the approvals that opened on a request's record since leave to it. */
export interface LeftToOthers {
  /** Another approval that opened since the request's approval did still has a request open: no value is put back. */
  open: boolean;
  /**
   * A request of an approval that opened after this request and is not over:
   * open, or decided and not judged yet. A held-back outcome waits for it.
   */
  undecided?: string;
  /** The status fields the newer approvals mirror onto, each with the newest request that does: not this request's to write. */
  statusFields: Map<string, string>;
}

/** One approval beside another on the record. */
interface Beside {
  /** Its requests, oldest first. */
  requests: Row[];
  newest: Row;
  open: boolean;
  /** When it was abandoned between two steps. */
  abandonedAt?: number;
  endedWithNoDecision: boolean;
}

/** `partial`: the record has more requests than one read takes, so an approval's first ones may be missing. */
async function approvalsBeside(host: OverlapHost, request: Row, since?: unknown): Promise<{ others: Beside[]; partial: boolean }> {
  const found = await host.engine.find('sys_approval_request', {
    where: {
      object_name: request.object_name, record_id: request.record_id,
      ...(since !== undefined ? { created_at: { $gt: since } } : {}),
    },
    fields: [
      'id', 'status', 'flow_run_id', 'root_run_id', 'created_at', 'completed_at', 'unjudged_since', 'node_config_json',
      'payload_json', HELD_READINGS_COLUMN,
    ],
    orderBy: [{ field: 'created_at', order: 'desc' }], limit: RECORD_SCAN_LIMIT, context: host.systemContext,
  });
  const groups = new Map<string, Row[]>();
  for (const r of (Array.isArray(found) ? [...found].reverse() : []) as Row[]) {
    if (isOfAnotherApproval(r, request)) groups.set(approvalKeyOf(r), [...(groups.get(approvalKeyOf(r)) ?? []), r]);
  }
  const newestOf = (requests: Row[]): Row => requests[requests.length - 1];
  const abandoned = await abandonedAmong(host, [...groups.values()].map(newestOf));
  const others = [...groups.values()].map((requests) => {
    const newest = newestOf(requests);
    const open = hasOpenRequest(requests, newest);
    const abandonedAt = abandoned.get(newest);
    return {
      requests, newest, open,
      ...(abandoned.has(newest) ? { abandonedAt } : {}),
      endedWithNoDecision: !open && (abandoned.has(newest) || ENDED_WITH_NO_DECISION.has(newest.status)),
    };
  });
  return { others, partial: Array.isArray(found) && found.length >= RECORD_SCAN_LIMIT };
}

/**
 * What the other approvals on `request`'s record leave to it, as
 * {@link LeftToOthers} says. `firstOpenedAt` is when its own approval opened
 * its first request. A `pending` request writes its own field: none opens
 * beside it.
 */
export async function leftToOthers(host: OverlapHost, request: Row, firstOpenedAt: unknown): Promise<LeftToOthers> {
  // Newest first: where the read is partial, what is missing opened before all it holds.
  const { others } = await approvalsBeside(host, request, firstOpenedAt);
  const left: LeftToOthers = { open: others.some((a) => a.open), statusFields: new Map() };
  if (request.status === 'pending') return left;
  const openedAt = timeOf(request.created_at);
  const newer = others
    .filter((a) => !a.endedWithNoDecision)
    .flatMap((a) => a.requests.filter((r) => timeOf(r.created_at) > openedAt).map((r) => ({ a, r })))
    .sort((x, y) => timeOf(y.r.created_at) - timeOf(x.r.created_at));
  for (const { a, r } of newer) {
    if (left.undecided === undefined && (a.open || a.requests.some(isMarked))) left.undecided = String(r.id);
    const field = statusFieldOf(r);
    if (field && !left.statusFields.has(field)) left.statusFields.set(field, String(r.id));
  }
  return left;
}

/** A newer approval's change that the record still holds, or may hold. */
export interface UnapprovedChange {
  request: string;
  why: string;
}

/**
 * Whether the record holds a change of a newer approval that ended without
 * approving, where `request`'s outcome is about to land: a field that such an
 * approval changed, and that reads none of what the first of them found there,
 * what `request` was decided on, and, where it was rejected, what its own save
 * replaced. What an approval found that had opened before `request`'s says
 * nothing of what was decided on, so there the fields `request`'s own save
 * changed are read too. A change a later approval approved is approved.
 * `undefined` where the record holds none. What cannot be read counts as held.
 */
export async function unapprovedChange(
  host: OverlapHost & { readonly engine: { getSchema?(object: string): unknown } },
  request: Row,
): Promise<UnapprovedChange | undefined> {
  const object = String(request.object_name);
  const endOf = (a: Beside) => a.abandonedAt ?? timeOf(a.newest.completed_at);
  const { others, partial } = await approvalsBeside(host, request);
  const newer = others
    .filter((a) => timeOf(a.newest.created_at) > timeOf(request.created_at))
    .sort((x, y) => (endOf(y) || 0) - (endOf(x) || 0));
  if (newer.length === 0) return undefined;
  const lastApproved = newer.findIndex((a) => !a.endedWithNoDecision && a.newest.status === 'approved');
  const unapproved = (lastApproved < 0 ? newer : newer.slice(0, lastApproved))
    .sort((x, y) => timeOf(x.requests[0].created_at) - timeOf(y.requests[0].created_at));
  const rows = await host.engine.find(object, { where: { id: request.record_id }, limit: 1, context: host.systemContext });
  const live = Array.isArray(rows) ? (rows[0] as Row | undefined) : undefined;

  const held = storedHeldReadings(request);
  /** Each field they changed: what the first of them found there, where that is known, and the one that changed it last. */
  const changed = new Map<string, { found: Row; by: string }>();
  for (const a of unapproved) {
    const by = String(a.newest.id);
    const carry = carriedPriorValues(a.requests);
    if (partial || !live || !carry || carry.carried === undefined) {
      return { request: by, why: `what the request '${by}' of another approval changed on the record could not be read.` };
    }
    const ownField = statusFieldOf(a.newest);
    const before = timeOf(a.requests[0].created_at) > timeOf(request.created_at) ? carry.carried ?? {} : undefined;
    for (const field of Object.keys(before ?? { ...held?.prior_values, ...carry.carried })) {
      if (field !== ownField) changed.set(field, { found: changed.get(field)?.found ?? before ?? {}, by });
    }
  }
  const types = fieldTypesOf(host.engine, object);
  for (const [field, { found, by }] of changed) {
    const settled = [found, held?.opening_reading, request.status === 'rejected' ? held?.prior_values : undefined];
    if (settled.some((values) => values && field in values && sameFieldValue(types[field], live![field], values[field]))) continue;
    return { request: by, why: `the record still holds a change of the request '${by}' of another approval, which ended without approving it.` };
  }
  return undefined;
}

/**
 * The submit snapshot (`payload_json`) that says what the status `field` read
 * before `request`'s approval and every approval it was opened over that ended
 * with no decision since. The approval that wrote the field last before
 * `request`'s opened is the one whose value `request` found. Where that one was
 * still on the record then and has ended with no decision, its own snapshot
 * answers instead, and so on down. Where that one was decided or is still open,
 * the value stands and the snapshot that found it answers. So does `request`'s
 * own where the record has more requests than one read takes.
 */
export async function snapshotBeforeOverlap(host: OverlapHost, request: Row, field: string): Promise<unknown> {
  const { others, partial } = await approvalsBeside(host, request);
  if (partial || !others.some((a) => a.endedWithNoDecision)) return request.payload_json;
  const own = await host.engine.find('sys_approval_request', {
    where: {
      object_name: request.object_name, record_id: request.record_id,
      ...(request.root_run_id ? { root_run_id: request.root_run_id } : request.flow_run_id ? { flow_run_id: request.flow_run_id } : { id: request.id }),
    },
    fields: ['id', 'created_at'], orderBy: [{ field: 'created_at', order: 'asc' }], limit: 1, context: host.systemContext,
  });
  // Each opening and each decision writes the field.
  const writes = others.flatMap((a) => a.requests.filter((r) => statusFieldOf(r) === field)
    .flatMap((r) => [r.created_at, ...(r.status === 'approved' || r.status === 'rejected' ? [r.completed_at] : [])])
    .map((at) => ({ a, at: timeOf(at) })))
    .sort((x, y) => y.at - x.at);
  let since = timeOf((Array.isArray(own) ? own[0]?.created_at : undefined) ?? request.created_at);
  let snapshot: unknown = request.payload_json;
  const passed = new Set<Beside>();
  // One that had ended with no decision by then had put back what it found.
  const wasOver = (a: Beside) => a.endedWithNoDecision && (a.abandonedAt ?? timeOf(a.newest.completed_at)) < since;
  for (;;) {
    const under = writes.find(({ a, at }) => at <= since && !passed.has(a) && !wasOver(a))?.a;
    if (!under?.endedWithNoDecision) return snapshot;
    passed.add(under);
    since = timeOf(under.requests[0].created_at);
    snapshot = under.requests[0].payload_json;
  }
}
