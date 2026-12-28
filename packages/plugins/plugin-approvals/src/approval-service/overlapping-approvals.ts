// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * What the restore puts back where approvals overlap on one record.
 *
 * A returned request does not hold its record, and neither does an approval
 * between two steps, so another approval can open there before the first one
 * ends. The rule, over all of them: when an approval ends without approving,
 * each field it changed goes back to the value of the last approval on the
 * record that was approved, or, where none was, to the earliest value. While
 * another approval that opened since is still open, nothing is put back: the
 * one that ends last puts back the fields of all of them.
 *
 * Nothing is stored for this. Every request already keeps what it read of the
 * record and when (`held-readings-store.ts`): the values its approval's save
 * replaced, the record as it opened, the record as it was sent back. Read
 * together, oldest first, those readings say what each approval changed and
 * what stood there before.
 *
 * What counts as changed by an approval is what R2 and R8 of ADR-0019 count:
 * the fields of its triggering save, and the fields that changed in one of its
 * revise windows. A window that was open while another approval was approved
 * counts from the approved values, and only once its request was submitted
 * again: until then nothing in it was put to an approver.
 *
 * [#46056] A field first changed in a revise window goes back to the moment the
 * approval's other fields go back to: before its save, or, where another
 * approval was approved since, the approved values.
 *
 * An approval whose node switches the restore off, or whose set is not
 * recorded, keeps its own changes. Where it ends last, the fields the others
 * left are put back all the same.
 *
 * A leaf module: it imports nothing from `../approval-service.ts`.
 */

import type { ExecutionContext } from '@objectstack/spec/kernel';
import { HELD_READINGS_COLUMN } from '../payload-redaction-middleware.js';
import { carriedPriorValues, sameHeldValue, storedHeldReadings, unrecordedReasonOf, type HeldReadings } from './held-readings-store.js';
import type { ApprovalEngine } from './options.js';
import { parseJson } from './parse-json.js';
import { supersededReturnedIds } from './superseded.js';
import { ABANDONED_KEY } from './status-mirror.js';
import { asSaved, byTime, heldBeforeSave, readingsOf, type Moment, type PutBack, type PutBackSet } from './values-before-save.js';

/** How many requests of one record are read (the newest). */
const RECORD_SCAN_LIMIT = 500;

type Row = Record<string, any>;
type Values = Record<string, unknown>;

export interface OverlapHost {
  readonly engine: Pick<ApprovalEngine, 'find'>;
  readonly systemContext: ExecutionContext;
}

const isValues = (v: unknown): v is Values => v !== null && typeof v === 'object' && !Array.isArray(v);
const timeOf = (v: unknown): number => (v == null ? NaN : new Date(v as string).getTime());

/** The approval a request belongs to: its root run, else its run, else the request alone. */
export function approvalKeyOf(request: Row): string {
  return String(request.root_run_id ?? request.flow_run_id ?? request.id);
}

/** Whether `other` is a request of another approval than `request`: of another root run, or of another run where either records none. */
export function isOfAnotherApproval(other: Row, request: Row): boolean {
  return other.root_run_id && request.root_run_id
    ? String(other.root_run_id) !== String(request.root_run_id)
    : String(other.flow_run_id ?? '') !== String(request.flow_run_id ?? '');
}

/**
 * Whether the approval of `requests`, oldest first, has one open: any
 * `pending` one, or one in its revise window. That is its newest, sent back;
 * or an older one, where all that opened since is the request of a parallel
 * branch, which the engine closed as it opened (`superseded.ts`).
 */
export async function hasOpenRequest(engine: Pick<ApprovalEngine, 'find'>, requests: readonly Row[]): Promise<boolean> {
  const newest = requests[requests.length - 1];
  if (newest?.status === 'returned' || requests.some((r) => r.status === 'pending')) return true;
  if (newest?.status !== 'recalled') return false;
  const returned = requests.filter((r) => r.status === 'returned');
  if (returned.length === 0) return false;
  const superseded = await supersededReturnedIds(engine, returned);
  return returned.some((r) => !superseded.has(String(r.id)));
}

/**
 * Those of `latest`, each the newest request of an approval, whose approval
 * was abandoned between two steps though the request stays `approved`, with
 * the time it was. The judgement of an approval marks the request; an approval
 * whose next step could not open carries no mark, but a `recall` on the trail
 * of its approved request.
 */
export async function abandonedAmong(host: OverlapHost, latest: readonly Row[]): Promise<Map<Row, number>> {
  const out = new Map<Row, number>();
  for (const r of latest) {
    const mark = parseJson<Values>(r.node_config_json, {})?.[ABANDONED_KEY];
    if (mark !== undefined) out.set(r, timeOf((mark as Values | null)?.at));
  }
  const approved = latest.filter((r) => r.status === 'approved' && !out.has(r));
  if (approved.length === 0) return out;
  const recalls = await host.engine.find('sys_approval_action', {
    where: { request_id: { $in: approved.map((r) => r.id) }, action: 'recall' },
    fields: ['id', 'request_id', 'created_at'], orderBy: [{ field: 'created_at', order: 'asc' }],
    limit: RECORD_SCAN_LIMIT, context: host.systemContext,
  });
  for (const recall of Array.isArray(recalls) ? recalls : []) {
    const r = approved.find((one) => String(one.id) === String(recall.request_id));
    // The first one: a refused step can be told more than once.
    if (r && !out.has(r)) out.set(r, timeOf(recall.created_at));
  }
  return out;
}

/** One approval on the record. */
interface Approval {
  /** Its requests, oldest first. */
  requests: Row[];
  openedAt: number;
  /** When it ended without approving; `undefined` where it is open or was approved. */
  endedAt?: number;
  open: boolean;
  statusField: string | null;
  restores: boolean;
}

/** Values to put back for an approval's changes, the moment they are from, and the moment just before the change. */
interface Change { values: Values; moment: Moment; read: Moment }

/** What the other approvals on a record say of what one of them puts back. */
export interface OverlappingApprovals {
  /** What the approvals read of the record, oldest first, without what one of them changed and put back. */
  readings: readonly Moment[];
  /**
   * What to put back, for the record as it now stands (`live`): the changes of
   * the approval, and of those that ended before it and left theirs. Absent
   * where they are its own alone and no other approval was approved since it
   * opened, so that its held set is the answer (`carriedPriorValues`).
   */
  valuesFor?(live: Values): PutBack;
}

/** The requests on one record, newest first, as {@link overlappingApprovals} reads them. */
export interface RequestsOnRecord {
  readonly rows: readonly Row[];
  /** The record has more requests than one read takes. */
  readonly partial: boolean;
}

/** The requests on `request`'s record, with what each read of the record. */
export async function requestsOnRecordOf(host: OverlapHost, request: Row): Promise<RequestsOnRecord> {
  const found = await host.engine.find('sys_approval_request', {
    where: { object_name: request.object_name, record_id: request.record_id },
    fields: [
      'id', 'status', 'flow_run_id', 'flow_node_id', 'root_run_id', 'created_at', 'completed_at', 'node_config_json', 'payload_json',
      HELD_READINGS_COLUMN,
    ],
    orderBy: [{ field: 'created_at', order: 'desc' }], limit: RECORD_SCAN_LIMIT, context: host.systemContext,
  });
  const rows: Row[] = Array.isArray(found) ? found : [];
  return { rows, partial: rows.length >= RECORD_SCAN_LIMIT };
}

/**
 * What the other approvals on the record say of what is put back as
 * `request`'s approval ends. `undefined` where there is none. `read` is the
 * record's requests where the caller read them.
 */
export async function overlappingApprovals(host: OverlapHost, request: Row, read?: RequestsOnRecord): Promise<OverlappingApprovals | undefined> {
  const found = (read ?? await requestsOnRecordOf(host, request)).rows;
  // The closing request as it now stands, never as an earlier read had it.
  const rows = [...found].reverse().map((r: Row) =>
    (String(r?.id) === String(request.id) ? { ...r, ...request } : r));
  if (!rows.some((r) => String(r.id) === String(request.id))) rows.push(request);
  const others = rows.filter((r) => isOfAnotherApproval(r, request));
  if (others.length === 0) return undefined;

  const groups = new Map<string, Row[]>();
  for (const r of others) groups.set(approvalKeyOf(r), [...(groups.get(approvalKeyOf(r)) ?? []), r]);
  const newestOf = (requests: Row[]): Row => requests[requests.length - 1];
  const abandoned = await abandonedAmong(host, [...groups.values()].map(newestOf));
  const own = await asApproval(host, rows.filter((r) => !isOfAnotherApproval(r, request)));
  const rest = await Promise.all([...groups.values()].map((requests) => asApproval(host, requests, abandoned.get(newestOf(requests)))));

  // The last approval that was approved: what the record held then stands.
  let approvedAt = -Infinity;
  let approved: Values | undefined;
  for (const a of rest) {
    const last = newestOf(a.requests);
    if (a.open || a.endedAt !== undefined || last.status !== 'approved') continue;
    const at = timeOf(last.completed_at);
    if (at > approvedAt) [approvedAt, approved] = [at, storedHeldReadings(last)?.opening_reading];
  }

  const ending = endingWith(own, rest);
  // Those that keep what they changed: it is not put back with a window it stands in.
  const keeping = rest.filter((a) => !a.restores || a.requests.some((r) => unrecordedReasonOf(r) !== undefined));
  const standing = standingMoments([own, ...rest], rest.filter((a) => a.endedAt !== undefined && !ending.includes(a) && !keeping.includes(a)));
  if (ending.length === 1 && approvedAt < own.openedAt && !keeping.some((a) => a.requests.some((r) => timeOf(r.created_at) > own.openedAt))) {
    return { readings: standing };
  }
  const statusFields = new Set([own, ...rest].map((a) => a.statusField));
  const readings = momentsOf([own, ...rest]);
  return {
    readings: standing,
    valuesFor: (live) => ({
      set: earliestOf(
        ending.filter((a) => a.restores).flatMap((a) => changesOf(a, readings, live, { at: approvedAt, values: approved }, keeping)), statusFields,
      ),
      readings: standing,
      kept: (field, since) => keptBetween(keeping, field, since, Infinity),
    }),
  };
}

async function asApproval(host: OverlapHost, requests: Row[], abandonedAt?: number): Promise<Approval> {
  const last = requests[requests.length - 1];
  const open = await hasOpenRequest(host.engine, requests);
  const endedAt = open ? undefined
    : last.status === 'rejected' || last.status === 'recalled' ? timeOf(last.completed_at) : abandonedAt;
  const config = parseJson<Values>(last.node_config_json, {});
  const field = config?.approvalStatusField;
  return {
    requests,
    openedAt: timeOf(requests[0].created_at),
    ...(endedAt !== undefined ? { endedAt } : {}),
    open,
    statusField: typeof field === 'string' && field ? field : null,
    restores: config?.restorePriorValues !== false,
  };
}

/**
 * `own`, and every approval that ended before it and put nothing back because
 * of it: one of `own`'s requests opened while that approval was on the record,
 * or while one was that had left its changes the same way. Not one that still
 * waits for another open approval, which then puts its changes back.
 */
function endingWith(own: Approval, rest: readonly Approval[]): Approval[] {
  const openedDuring = (a: Approval, since: number, until: number) =>
    a.requests.some((r) => timeOf(r.created_at) > since && timeOf(r.created_at) <= until);
  const out = [own];
  for (let i = 0; i < out.length; i++) {
    for (const a of rest) {
      if (out.includes(a) || a.endedAt === undefined) continue;
      if (out[i].endedAt !== undefined && out[i] !== own && out[i].endedAt! < a.endedAt) continue;
      if (openedDuring(out[i], a.openedAt, a.endedAt)) out.push(a);
    }
  }
  return out.filter((a) => a === own || !rest.some((o) => o.open && openedDuring(o, a.openedAt, Infinity)));
}

/** Every reading of the record the approvals took, oldest first. */
function momentsOf(approvals: readonly Approval[]): Moment[] {
  return approvals.flatMap(({ requests, openedAt }) => {
    const set = carriedPriorValues(requests)?.carried;
    return [
      ...(isValues(storedHeldReadings(requests[0])?.prior_values) && isValues(set) ? [heldBeforeSave(requests, set, openedAt).moment] : []),
      ...readingsOf(requests),
    ];
  }).filter((m) => Number.isFinite(m.at)).sort(byTime);
}

/**
 * Every reading of the record the approvals took, and what each save left on
 * it, oldest first: without the fields that one of `gone` had changed then.
 * Those ended and put their changes back, the last of several that overlap
 * for all of them.
 */
function standingMoments(approvals: readonly Approval[], gone: readonly Approval[]): Moment[] {
  const spans: { from: Moment; until: number; fields: Set<string> }[] = [];
  for (const { requests, openedAt, endedAt } of [...gone].sort((a, b) => b.openedAt - a.openedAt)) {
    // Newest first: one that was still there as a later one opened left its changes to that one.
    const until = Math.max(endedAt!, ...spans.filter((s) => s.from.at <= endedAt!).map((s) => s.until));
    const set = carriedPriorValues(requests)?.carried;
    spans.push({ from: { at: openedAt, order: 0, record: {} }, until, fields: new Set(isValues(set) ? Object.keys(set) : []) });
  }
  return [...momentsOf(approvals), ...approvals.flatMap((a) => asSaved(a.requests))].filter((m) => Number.isFinite(m.at)).sort(byTime).map((m) => {
    const there = spans.filter(({ from, until }) => byTime(from, m) < 0 && m.at <= until);
    return there.length === 0 ? m : { ...m, record: Object.fromEntries(Object.entries(m.record).filter(([f]) => !there.some((s) => s.fields.has(f)))) };
  });
}

/** The fields of the first request's set that its triggering save changed, without those a revise window added. */
function savedOver(prior: Values, first: HeldReadings): Values {
  const opening = first.opening_reading;
  return Object.fromEntries(Object.entries(prior).filter(([f, v]) => !opening || !(f in opening) || !sameHeldValue(opening[f], v)));
}

/** Whether one of `keeping` changed `field` in a save or a window of its own between `from` and `until`, or may have: its set is not recorded. */
function keptBetween(keeping: readonly Approval[], field: string, from: number, until: number): boolean {
  return keeping.some((a) => {
    if (!a.requests.some((r) => timeOf(r.created_at) > from && timeOf(r.created_at) <= until)) return false;
    const carry = carriedPriorValues(a.requests);
    return carry?.carried === undefined || (isValues(carry.carried) && field in carry.carried);
  });
}

/** What `approval` changed on the record since `since`: each field with the value to put back, and the moment that is from. */
function changesOf(
  approval: Approval, readings: readonly Moment[], live: Values, since: { at: number; values?: Values }, keeping: readonly Approval[],
): Change[] {
  const { requests, openedAt } = approval;
  const out: Change[] = [];
  const first = storedHeldReadings(requests[0]);
  // A set that is `null` (no update of the record started the approval) or not
  // recorded holds no value, and a revision does not grow it (R3, R8).
  const set = carriedPriorValues(requests)?.carried;
  if (!isValues(first?.prior_values) || !isValues(set)) return out;
  const { moment: beforeSave, joined } = heldBeforeSave(requests, set, openedAt);
  const saved = Object.entries(savedOver(first.prior_values, first)).filter(([f]) => !joined.has(f));
  if (openedAt >= since.at) out.push({ values: Object.fromEntries(saved), moment: beforeSave, read: beforeSave });
  /** The moment what a revise window changed goes back to. */
  const base: Moment = since.at > openedAt ? { at: since.at, order: 0, record: since.values ?? {} } : beforeSave;
  for (const [i, r] of requests.entries()) {
    const held = storedHeldReadings(r);
    const sentBackAt = timeOf(held?.send_back_read_at);
    if (!held?.send_back_reading || !Number.isFinite(sentBackAt)) continue;
    const next = requests.slice(i + 1).find((one) => timeOf(one.created_at) > sentBackAt);
    const closedAt = next ? timeOf(next.created_at) : approval.endedAt ?? Infinity;
    if (closedAt <= since.at) continue;
    const spans = sentBackAt < since.at;
    if (spans && (!next || !since.values)) continue;
    const from: Moment = spans ? { at: since.at, order: 0, record: since.values! } : { at: sentBackAt, order: 3, record: held.send_back_reading };
    // The last value read in the window: one that changed and came back did not change (R8).
    const last: Values = Object.assign({}, ...readings.filter((one) => one.at > from.at && one.at <= closedAt).map((one) => one.record),
      closedAt === Infinity ? live : {});
    const changed = Object.entries(from.record).filter(([f, v]) =>
      (f in last && !sameHeldValue(last[f], v))
      // Joined the set as this window closed.
      || (!spans && isValues(held.prior_values) && f in held.prior_values && sameHeldValue(held.prior_values[f], v)));
    const atBase = (f: string) => f in base.record && !keptBetween(keeping, f, base.at, from.at);
    out.push(
      { values: Object.fromEntries(changed.filter(([f]) => atBase(f)).map(([f]) => [f, base.record[f]])), moment: base, read: from },
      { values: Object.fromEntries(changed.filter(([f]) => !atBase(f))), moment: from, read: from },
    );
  }
  return out;
}

/** Per field, the value from the earliest moment, and the moment just before the first change. */
function earliestOf(changes: Change[], except: ReadonlySet<string | null>): PutBackSet {
  const out: PutBackSet = {};
  for (const { values, moment, read } of changes.sort((a, b) => byTime(a.moment, b.moment))) {
    for (const [f, value] of Object.entries(values)) {
      if (except.has(f)) continue;
      out[f] ??= { value, moment, read };
      if (byTime(read, out[f].read!) < 0) out[f].read = read;
    }
  }
  return out;
}
