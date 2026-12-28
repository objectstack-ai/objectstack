// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * What stands beside an approval as its outcome lands, where more than one ran
 * on the record: whether a newer approval is still undecided, whose the status
 * field is, whether the record still holds what the approval approved, and
 * what the record read before it was submitted.
 *
 * The rule: an outcome waits until every newer approval on the record has
 * ended. One that ended with no decision (recalled, cancelled, abandoned)
 * leaves nothing behind it and does not count, once what it changed was put
 * back: its mark says that this is still to be done. One that was decided keeps
 * the status field and the values it approved.
 *
 * A leaf module: it imports nothing from `../approval-service.ts`.
 */

import type { ApprovalNodeConfig } from '@objectstack/spec/automation';
import { isMarked } from './between-steps.js';
import { carriedPriorValues, sameHeldValue, storedHeldReadings } from './held-readings-store.js';
import { HELD_READINGS_COLUMN } from '../payload-redaction-middleware.js';
import { abandonedAmong, approvalKeyOf, hasOpenRequest, isOfAnotherApproval, overlappingApprovals, type OverlapHost } from './overlapping-approvals.js';
import { parseJson } from './parse-json.js';
import { ABANDONED_KEY, OUTCOME_REFUSED_KEY } from './status-mirror.js';
import { fieldTypesOf, sameFieldValue } from './stored-value-equality.js';
import { heldBeforeSave, heldOncePutBack, inputsOf, unitGroupsOf } from './values-before-save.js';

/** How many requests of one record are read (the newest). */
const RECORD_SCAN_LIMIT = 500;

type Row = Record<string, any>;

const timeOf = (v: unknown): number => (v == null ? NaN : new Date(v as string).getTime());
export const statusFieldOf = (r: Row) => parseJson<ApprovalNodeConfig>(r.node_config_json, { approvers: [] } as any).approvalStatusField;
const ENDED_WITH_NO_DECISION: ReadonlySet<unknown> = new Set(['recalled', 'cancelled']);

/** What the approvals that opened on a request's record since leave to it. */
export interface LeftToOthers {
  /** Another approval that opened since the request's approval did still has a request open: no value is put back. */
  open: boolean;
  /**
   * A request of an approval that opened after this request and is not over:
   * open, decided and not judged yet, or ended with no decision and its
   * changes not put back yet. A held-back outcome waits for it. One that is
   * over but for a refused write of another status field is not waited for: the
   * hold of the waiting one may be what refuses it.
   */
  undecided?: string;
  /** The status fields the newer approvals mirror onto, each with the newest request that does: not this request's to write. */
  statusFields: Map<string, string>;
  /** One that opened since the request was decided has ended with no decision already. */
  over: boolean;
}

/** One approval beside another on the record. */
export interface Beside {
  /** Its requests, oldest first. */
  requests: Row[];
  newest: Row;
  open: boolean;
  /** When it was abandoned between two steps. */
  abandonedAt?: number;
  endedWithNoDecision: boolean;
  /** It ended so, and the record was not put back yet. */
  putBackDue: boolean;
}

/**
 * Whether the approval of `requests` ended with no decision and its put-back
 * is still to be done. The write that closes a request so marks it, whether or
 * not a parallel branch opened one since, and the mark goes once the record was
 * put back; an approval abandoned between two
 * steps keeps the marks of its decisions until then, or notes the put-back.
 */
function putBackIsDue(requests: readonly Row[], newest: Row, abandoned: boolean): boolean {
  if (newest.status === 'recalled') return requests.some((r) => r.status === 'recalled' && isMarked(r));
  if (!abandoned || !requests.some(isMarked)) return false;
  return parseJson<Row>(newest.node_config_json, {})?.[ABANDONED_KEY]?.put_back_at == null;
}

/**
 * `own`: the requests of `request`'s approval, oldest first. `partial`: the
 * record has more requests than one read takes, so an approval's first ones
 * may be missing.
 */
export async function approvalsBeside(
  host: OverlapHost, request: Row, since?: unknown,
): Promise<{ others: Beside[]; own: Row[]; partial: boolean }> {
  return besideIn(host, request, await requestsOnRecord(host, request, since));
}

/** The requests on `request`'s record, those opened after `since` where it is given, newest first, at most {@link RECORD_SCAN_LIMIT}. */
async function requestsOnRecord(host: OverlapHost, request: Row, since?: unknown): Promise<Row[]> {
  const found = await host.engine.find('sys_approval_request', {
    where: {
      object_name: request.object_name, record_id: request.record_id,
      ...(since !== undefined ? { created_at: { $gt: since } } : {}),
    },
    fields: [
      'id', 'status', 'flow_run_id', 'flow_node_id', 'root_run_id', 'created_at', 'completed_at', 'unjudged_since', 'node_config_json',
      'updated_at', 'payload_json', HELD_READINGS_COLUMN,
    ],
    orderBy: [{ field: 'created_at', order: 'desc' }], limit: RECORD_SCAN_LIMIT, context: host.systemContext,
  });
  return Array.isArray(found) ? found : [];
}

/** {@link approvalsBeside} for the requests `found`, newest first. */
async function besideIn(host: OverlapHost, request: Row, found: readonly Row[]): Promise<{ others: Beside[]; own: Row[]; partial: boolean }> {
  const groups = new Map<string, Row[]>();
  const own: Row[] = [];
  for (const r of [...found].reverse()) {
    if (!isOfAnotherApproval(r, request)) own.push(r);
    else groups.set(approvalKeyOf(r), [...(groups.get(approvalKeyOf(r)) ?? []), r]);
  }
  const newestOf = (requests: Row[]): Row => requests[requests.length - 1];
  const abandoned = await abandonedAmong(host, [...groups.values()].map(newestOf));
  const others = await Promise.all([...groups.values()].map(async (requests) => {
    const newest = newestOf(requests);
    const open = await hasOpenRequest(host.engine, requests);
    const abandonedAt = abandoned.get(newest);
    const endedWithNoDecision = !open && (abandoned.has(newest) || ENDED_WITH_NO_DECISION.has(newest.status));
    return {
      requests, newest, open,
      ...(abandoned.has(newest) ? { abandonedAt } : {}),
      endedWithNoDecision, putBackDue: endedWithNoDecision && putBackIsDue(requests, newest, abandoned.has(newest)),
    };
  }));
  return { others, own, partial: found.length >= RECORD_SCAN_LIMIT };
}

/**
 * What the other approvals on `request`'s record leave to it, as
 * {@link LeftToOthers} says: those opened since its own approval opened its
 * first request. A `pending` request writes its own field: none opens beside
 * it. That first request is found in the one read of the record's requests.
 * Where the record has more than one read takes, it may be older than all of
 * them, and is asked for by itself.
 */
export async function leftToOthers(host: OverlapHost, request: Row): Promise<LeftToOthers> {
  const own = request.root_run_id ? { root_run_id: request.root_run_id }
    : request.flow_run_id ? { flow_run_id: request.flow_run_id } : { id: request.id };
  const [column, key] = Object.entries(own)[0];
  let found = await requestsOnRecord(host, request);
  const mine = found.filter((r) => String(r[column] ?? '') === String(key));
  let first: Row | undefined = mine[mine.length - 1];
  if (found.length >= RECORD_SCAN_LIMIT) {
    const oldest = await host.engine.find('sys_approval_request', {
      where: { object_name: request.object_name, record_id: request.record_id, ...own }, fields: ['id', 'created_at'],
      orderBy: [{ field: 'created_at', order: 'asc' }], limit: 1, context: host.systemContext,
    });
    first = Array.isArray(oldest) ? oldest[0] : undefined;
  }
  const since = timeOf(first?.created_at ?? request.created_at);
  // Newest first: where the read is partial, what is missing opened before all it holds.
  if (!Number.isNaN(since)) found = found.filter((r) => timeOf(r.created_at) > since);
  const { others } = await besideIn(host, request, found);
  const left: LeftToOthers = {
    open: others.some((a) => a.open), statusFields: new Map(),
    over: others.some((a) => a.endedWithNoDecision && a.requests.some((r) => timeOf(r.created_at) >= timeOf(request.completed_at))),
  };
  if (request.status === 'pending') return left;
  const openedAt = timeOf(request.created_at);
  const newer = others
    .filter((a) => !a.endedWithNoDecision || a.putBackDue)
    .flatMap((a) => a.requests.filter((r) => timeOf(r.created_at) > openedAt).map((r) => ({ a, r })))
    .sort((x, y) => timeOf(y.r.created_at) - timeOf(x.r.created_at));
  const onlyRefusedElsewhere = ({ newest }: Beside) => statusFieldOf(newest) !== statusFieldOf(request)
    && parseJson<Row>(newest.node_config_json, {})[OUTCOME_REFUSED_KEY] !== undefined;
  for (const { a, r } of newer) {
    if (left.undecided === undefined && (a.open || a.putBackDue || (a.requests.some(isMarked) && !onlyRefusedElsewhere(a)))) left.undecided = String(r.id);
    if (a.endedWithNoDecision) continue;
    const field = statusFieldOf(r);
    if (field && !left.statusFields.has(field)) left.statusFields.set(field, String(r.id));
  }
  return left;
}

/** What the status field reads as an approval that ended with no decision is put back. */
export interface PutBackGround {
  /** The value of the field. The write that puts it back lands only while it still reads this. */
  held: unknown;
  /** The outcome of another approval landed on it since: not this one's to write. */
  taken: boolean;
  /** The put-back was made once already; what is left of it is tried again. */
  again: boolean;
  /** What the note of the put-back says for the request's timeline: why the approval ended, and what became of the field. */
  told?: { why: string; status: string };
}

/**
 * What `field` reads as the abandoned approval of `request` is put back, and
 * whose it is. Once a put-back was noted (`put_back_at`, beside what the field
 * read then, `left`) an older outcome waits no longer, so the field is another's
 * where it reads the outcome of another approval that landed since, or where
 * one landed on it and it reads something else than it was left at. An outcome
 * without a mark counts where it was written since `request` opened: it would
 * have waited, and the clocks of two processes are never that far apart. A
 * value with no such outcome is nobody's, as one the app wrote while the values
 * were restored: the put-back that is tried again writes over it, as the first
 * one does. The field is read first and the request last: an outcome that lands
 * in between has changed the field, or shows here.
 */
export async function putBackGround(host: OverlapHost, request: Row, field: string): Promise<PutBackGround> {
  const rows = await host.engine.find(String(request.object_name), {
    where: { id: request.record_id }, fields: ['id', field], limit: 1, context: host.systemContext,
  });
  const held = (Array.isArray(rows) ? rows[0] : undefined)?.[field] ?? null;
  const { others } = await approvalsBeside(host, request);
  const stored = await host.engine.find('sys_approval_request', {
    where: { id: request.id }, fields: ['id', 'node_config_json'], limit: 1, context: host.systemContext,
  });
  const note = parseJson<Row>((Array.isArray(stored) ? stored[0] : undefined)?.node_config_json, {})?.[ABANDONED_KEY];
  const again = note?.put_back_at != null;
  const onField = others.filter((a) => !a.open && !a.endedWithNoDecision && statusFieldOf(a.newest) === field
    && (a.requests.some(isMarked) || (again && timeOf(a.newest.updated_at) >= timeOf(request.created_at))));
  const moved = again && 'left' in note && !sameHeldValue(note.left, held);
  return {
    held, again, taken: onField.some((a) => moved || sameHeldValue(a.newest.status, held)),
    ...(typeof note?.reason === 'string' && typeof note.status === 'string' ? { told: { why: note.reason, status: note.status } } : {}),
  };
}

/** Why an outcome does not land on what the record holds. */
export interface UnapprovedChange {
  /** The newest approval's request that stood on the record meanwhile. */
  request: string;
  why: string;
  /** The fields that changed, where they could be read. */
  fields: string[];
}

/**
 * Whether the record changed while a newer approval that ended without
 * approving stood on it, where `request`'s outcome is about to land. Every
 * field `request` read as it opened is compared, whoever wrote it: it has to
 * read what `request` was decided on, what the last approval approved since,
 * or what the first of those newer approvals found there. A status field of
 * an approval is not compared. [#46056] A number is compared in its unit: it
 * reads what was settled only where that was read in the unit the record holds
 * now, so half of one state beside half of another is a change. `undefined` where nothing changed. What cannot
 * be read counts as changed.
 */
export async function unapprovedChange(
  host: OverlapHost & { readonly engine: { getSchema?(object: string): unknown } },
  request: Row,
): Promise<UnapprovedChange | undefined> {
  const object = String(request.object_name);
  const endOf = (a: Beside) => a.abandonedAt ?? timeOf(a.newest.completed_at);
  const { others, own, partial } = await approvalsBeside(host, request);
  const newer = others
    .filter((a) => timeOf(a.newest.created_at) > timeOf(request.created_at))
    .sort((x, y) => (endOf(y) || 0) - (endOf(x) || 0));
  const lastApproved = newer.findIndex((a) => !a.endedWithNoDecision && a.newest.status === 'approved');
  const approved = lastApproved < 0 ? undefined : newer[lastApproved];
  const unapproved = (approved ? newer.slice(0, lastApproved) : newer)
    .sort((x, y) => timeOf(x.requests[0].created_at) - timeOf(y.requests[0].created_at));
  if (unapproved.length === 0) return undefined;
  const by = String(unapproved[unapproved.length - 1].newest.id);
  const rows = await host.engine.find(object, { where: { id: request.record_id }, limit: 1, context: host.systemContext });
  const live = Array.isArray(rows) ? (rows[0] as Row | undefined) : undefined;
  const held = storedHeldReadings(request);
  if (!live || !held?.opening_reading) {
    return { request: by, fields: [], why: `whether the record changed while the request '${by}' of another approval stood on it could not be read.` };
  }

  // What the first of them found speaks for the record before all of them, where none of them stood on it earlier.
  const since = approved ? endOf(approved) : timeOf(request.created_at);
  const [first] = unapproved;
  const groups = unitGroupsOf(host.engine, object, statusFieldOf(request));
  const members = groups.flatMap(inputsOf);
  const only = (record: Row) => Object.fromEntries(Object.entries(record).filter(([f]) => members.includes(f)));
  let found = !partial && timeOf(first.requests[0].created_at) > since ? foundAtOpening(first.requests[0]) : undefined;
  if (found && members.length > 0) {
    // A number and its unit from before the save, not one of them as the request opened.
    const set = carriedPriorValues(first.requests)?.carried;
    const before = set && heldBeforeSave(first.requests, set, timeOf(first.requests[0].created_at)).moment.record;
    if (before) found = { ...Object.fromEntries(Object.entries(found).filter(([f]) => !members.includes(f))), ...only(before) };
  }
  const rejected = request.status === 'rejected';
  const settled = [
    held.opening_reading, rejected ? held.prior_values : undefined,
    // [#46056] What its restore writes: a field a revise window changed, and a unit, are not in the set at that value.
    ...(rejected && !partial ? heldOncePutBack(host.engine, object, own, statusFieldOf(request)) : []),
    // Another approval may have read a number in the old unit last, before this request opened.
    ...(rejected && !partial && members.length > 0
      ? ((await overlappingApprovals(host, request))?.readings ?? []).filter((m) => m.at <= timeOf(request.created_at)).map((m) => only(m.record)) : []),
    approved && storedHeldReadings(approved.newest)?.opening_reading, found,
  ].filter((values) => !!values);
  const statusFields = new Set([request, ...others.flatMap((a) => a.requests)].map(statusFieldOf));
  const types = fieldTypesOf(host.engine, object);
  const reads = (values: Row, field: string) => field in values && sameFieldValue(types[field], live[field], values[field]);
  /** Whether `values` holds a number in the unit the record holds. */
  const inUnit = (values: Row, field: string) => (groups.flatMap((g) => g.numbers).find((n) => n.field === field)?.within ?? []).every((f) => reads(values, f));
  const fields = [...new Set(settled.flatMap((values) => Object.keys(values)))].filter((field) => !statusFields.has(field)
    && !settled.some((values) => reads(values, field) && inUnit(values, field)));
  if (fields.length === 0) return undefined;
  return {
    request: by, fields,
    why: `the record changed while the request '${by}' of another approval stood on it, and no approval approved the change.`,
  };
}

/** What the record held before the save that opened `first`, an approval's first request. A field that says two things is left out. */
function foundAtOpening(first: Row): Row | undefined {
  const held = storedHeldReadings(first);
  if (!held?.opening_reading || !('prior_values' in held)) return undefined;
  const out: Row = { ...held.opening_reading };
  for (const [field, value] of Object.entries(held.prior_values ?? {})) {
    // Changed in the revise window, not by the save: what the window found may have been written since the opening.
    const joinedLater = held.send_back_reading && field in held.send_back_reading && sameHeldValue(held.send_back_reading[field], value);
    if (!joinedLater) out[field] = value;
    else if (!sameHeldValue(out[field], value)) delete out[field];
  }
  return out;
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
