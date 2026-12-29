// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0019 R2 / R3 / R8, #40399] What a request holds of its record beside the
 * snapshot, as the approvals plugin writes it: `sys_approval_request.prior_values_json`,
 * one JSON value.
 *
 *  - `prior_values` — for each field the triggering save changed (R2), the
 *    value it held before that save. `null` when an update of this record did
 *    not start the approval's run (a create, a manual submit, an action, an
 *    API call, a schedule, an item of a `map` over other records): holding
 *    none is a recorded fact (R3). Every request of the approval carries the
 *    same set; a revision grows it (R8), and a value once held never changes.
 *    [#45266] Beside it, `prior_values_from_send_back`: the names of the
 *    fields a revision grew it by, whose values were read at a send-back.
 *  - `opening_reading` — the stored record as THIS request opened, of the
 *    fields of R2's kind. Kept on every request (▲4).
 *  - `send_back_reading` — the stored record as the request was sent back, as
 *    the revise window opened (R8). Only on a request that was sent back.
 *    [N4] Beside it, `send_back_read_at`: when that reading was taken (ISO
 *    text). It names no field and no value.
 *
 * This module computes and stores them; `rows.ts` serves them, and the
 * redaction seams narrow them per reader as they narrow the snapshot
 * (`payload-redaction.ts`). The restore reads them back as the system
 * (`prior-values-restore.ts`).
 *
 * A failure here never blocks the approval: an opening, a send-back, a
 * resubmit or a recall goes on, the request holds what could be written, and
 * the failure is logged at `warn`.
 */

import { COMPUTED_VALUE_TYPES, isCredentialFieldType } from '@objectstack/spec/data';
import { HELD_READINGS_COLUMN } from '../payload-redaction-middleware.js';
import type { ExcludedUsers } from './excluded-users.js';
import type { ApprovalEngine, ApprovalServiceOptions } from './options.js';
import { parseJson } from './parse-json.js';

const SYSTEM_CTX = { isSystem: true, positions: [], permissions: [] } as const;

/** The parsed column (`HELD_READINGS_COLUMN`). Each member is present only when recorded. */
export interface HeldReadings {
  prior_values?: Record<string, unknown> | null;
  /**
   * [#45266] The fields of {@link prior_values} that joined the set as a revise
   * window closed: each holds the value read at that send-back. The triggering
   * save changed every other field of the set, and holds its value before that
   * save. Written beside a set on every request; absent where an earlier
   * request of the approval, opened before requests recorded the names, held a
   * set without them: which of its values came from a send-back is then not
   * known, and is never guessed. A server of an earlier release that closes a
   * revise window grows the set and keeps this list as it was, so after a
   * rollback, or beside an older node, the list can miss a name.
   */
  prior_values_from_send_back?: string[];
  opening_reading?: Record<string, unknown>;
  send_back_reading?: Record<string, unknown>;
  /** [N4] When {@link send_back_reading} was taken (ISO text); read by {@link carriedPriorValues}. */
  send_back_read_at?: string;
  /**
   * [N8] Why `prior_values` is absent (not recorded), as the opening knew it:
   * an earlier request of the approval was opened before requests recorded
   * the set, or the set could not be read. Written only beside an absent set;
   * names no field and no value.
   */
  prior_values_unrecorded?: PriorValuesUnrecordedReason;
  /**
   * [#46497] The people the step keeps from approving, by the field that named
   * them as the request opened (`excluded-users.ts`, which reads it back).
   * Present exactly where the step sets `excludeUsersInFields`.
   */
  excluded_users?: ExcludedUsers;
}

/** Why a request records no set ({@link HeldReadings.prior_values_unrecorded}). */
export type PriorValuesUnrecordedReason = 'opened_before_recording' | 'unreadable';

/**
 * [N8] Why `row` (a stored request) records no set, or `undefined` where it
 * records one (`null` included). A row whose column is empty was opened
 * before requests recorded the set; a row that records readings but no set
 * says why, else it could not be read.
 */
export function unrecordedReasonOf(row: unknown): PriorValuesUnrecordedReason | undefined {
  const held = storedHeldReadings(row);
  if (!held) return 'opened_before_recording';
  if ('prior_values' in held) return undefined;
  return held.prior_values_unrecorded === 'opened_before_recording' ? 'opened_before_recording' : 'unreadable';
}

/**
 * [R2 ▲2] The fields no save "changes" in the sense of the set, whatever its
 * two rows say: the row's id and the stamps the engine writes on every write.
 */
const STAMPED_FIELDS: ReadonlySet<string> = new Set([
  'id', '_id', 'created_at', 'created_by', 'updated_at', 'updated_by', 'modified_at', 'modified_by',
]);

const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  v !== null && typeof v === 'object' && !Array.isArray(v);

/** Key-order-blind equality of two stored values (JSON-shaped). */
export function sameHeldValue(a: unknown, b: unknown): boolean {
  return JSON.stringify(canonical(a ?? null)) === JSON.stringify(canonical(b ?? null));
}

/** `v` with every object's keys in sorted order, and a date as its ISO text. */
function canonical(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(canonical);
  if (v instanceof Date) return v.toISOString();
  if (!isPlainObject(v)) return v === undefined ? null : v;
  const out: Record<string, unknown> = {};
  for (const k of Object.keys(v).sort()) out[k] = canonical(v[k]);
  return out;
}

/**
 * [R2 ▲2] The fields of the set's kind on `object`: the record's own stored
 * fields, without the status mirror field (`statusField`), the computed types
 * (`formula`, `summary`, `autonumber`), the stamps, and the fields the run does
 * not hold (credential-class and `internal`).
 *
 * `undefined` when the engine declares no schema for the object (a double
 * without `getSchema`, an unregistered object): the caller then reads the
 * fields off the rows themselves, under the same exclusions it can apply.
 */
export function heldFieldKindOf(
  engine: Pick<ApprovalEngine, 'getSchema'>,
  object: string,
  statusField?: string | null,
): string[] | undefined {
  let schema: unknown;
  try {
    schema = engine.getSchema?.(object);
  } catch {
    schema = undefined;
  }
  const fields = isPlainObject(schema) && isPlainObject(schema.fields) ? schema.fields : undefined;
  if (!fields) return undefined;
  const out: string[] = [];
  for (const [name, def] of Object.entries(fields)) {
    if (STAMPED_FIELDS.has(name) || name === statusField) continue;
    const d = isPlainObject(def) ? def : {};
    if (d.internal === true) continue;
    if (isCredentialFieldType(d.type) || COMPUTED_VALUE_TYPES.has(String(d.type))) continue;
    out.push(name);
  }
  return out;
}

/** The fields to read off `rows` when no schema answers ({@link heldFieldKindOf}). */
function fieldsOfRows(rows: unknown[], statusField?: string | null): string[] {
  const names = new Set<string>();
  for (const row of rows) {
    if (!isPlainObject(row)) continue;
    for (const k of Object.keys(row)) if (!STAMPED_FIELDS.has(k) && k !== statusField) names.add(k);
  }
  return [...names];
}

/** `record`'s values of `fields`, the absent ones left out. */
export function readingOf(record: unknown, fields: readonly string[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (!isPlainObject(record)) return out;
  for (const f of fields) if (f in record) out[f] = record[f];
  return out;
}

/**
 * [R2 / R3] The prior values of a triggering save: for each field of the
 * kind whose value in `record` (the row as saved) differs from `previous`
 * (the row as it stood before), the value it held before. `null` when
 * `previous` is not the pre-image of an update of THIS record: none handed
 * (a create, a manual submit), or the pre-image of another record (an item
 * of a `map` over other records).
 */
export function priorValuesOf(
  record: unknown,
  previous: unknown,
  fields: readonly string[] | undefined,
  statusField?: string | null,
): Record<string, unknown> | null {
  if (!isPlainObject(record) || !isPlainObject(previous) || Object.keys(previous).length === 0) return null;
  const id = record.id ?? record._id;
  const prevId = previous.id ?? previous._id;
  if (id == null || prevId == null || String(id) !== String(prevId)) return null;
  const kind = fields ?? fieldsOfRows([record, previous], statusField);
  const out: Record<string, unknown> = {};
  for (const f of kind) {
    if (!(f in record) && !(f in previous)) continue;
    if (sameHeldValue(record[f], previous[f])) continue;
    out[f] = previous[f] === undefined ? null : previous[f];
  }
  return out;
}

/**
 * [R8 ▲9] Grow a held set at the close of a revise window (a resubmit, or a
 * recall from the window): every field of the kind NOT yet in the set whose
 * value in `live` differs from the send-back reading joins it, with the
 * reading's value. A prior value the set already holds never changes. A set
 * that is `null` (none held) or absent (not recorded) stays as it is.
 */
export function grownPriorValues(
  prior: Record<string, unknown> | null | undefined,
  sendBackReading: Record<string, unknown> | undefined,
  live: unknown,
  fields: readonly string[],
): Record<string, unknown> | null | undefined {
  if (!isPlainObject(prior) || !sendBackReading || !isPlainObject(live)) return prior;
  let grown: Record<string, unknown> | undefined;
  for (const f of fields) {
    if (f in prior) continue;
    if (!(f in sendBackReading) && !(f in live)) continue;
    if (sameHeldValue(live[f], sendBackReading[f])) continue;
    grown ??= { ...prior };
    grown[f] = sendBackReading[f] === undefined ? null : sendBackReading[f];
  }
  return grown ?? prior;
}

/** Whether `v` is a list of field names ({@link HeldReadings.prior_values_from_send_back}). */
export const isFieldNameList = (v: unknown): v is string[] =>
  Array.isArray(v) && v.every((name) => typeof name === 'string');

/** The parsed column of a stored request row; `undefined` when it holds nothing. */
export function storedHeldReadings(raw: unknown): HeldReadings | undefined {
  const parsed = parseJson<unknown>((raw as Record<string, unknown> | null)?.[HELD_READINGS_COLUMN], undefined);
  return isPlainObject(parsed) ? (parsed as HeldReadings) : undefined;
}

type Logger = ApprovalServiceOptions['logger'];

/** The stored record, read as the system; `undefined` when it cannot be read. */
async function readStored(engine: ApprovalEngine, object: string, recordId: string): Promise<unknown> {
  const rows = await engine.find(object, { where: { id: recordId }, limit: 1, context: SYSTEM_CTX });
  return Array.isArray(rows) ? rows[0] : rows;
}

/**
 * How many earlier requests of one approval on one record the carry reads:
 * the newest ones, when an approval has more.
 */
const CARRY_SCAN_LIMIT = 500;

/**
 * [R3 / R8 ▲9] The set an opening carries from the approval's earlier requests
 * on the same record (`earlier`, oldest first), or `undefined` when there are
 * none and the set comes from the triggering save.
 *
 * The set is the approval's, not a step's: the opening carries the sets of
 * EVERY earlier request of the approval merged, a field held on more than one
 * keeping the earliest-held value (a held prior value never changes). So a
 * revision's growth, written on the request that was sent back, reaches every
 * later opening, whichever step it is: the next round of the same step, a
 * sibling step that runs beside it, or an earlier step a resubmit re-enters.
 *
 * An earlier request that records no set leaves this one's "not recorded" too
 * (`{ carried: undefined }`), never a set guessed from the requests that do.
 * [N8] The answer says why (`unrecorded`): a request opened before requests
 * recorded the set, or one whose set could not be read as it opened.
 */
export function carriedPriorValues(
  earlier: readonly unknown[],
): {
  carried: Record<string, unknown> | null | undefined;
  /** The names carried with the set; `undefined` when an earlier set does not record them. */
  fromSendBack?: string[];
  unrecorded?: PriorValuesUnrecordedReason;
} | undefined {
  const rows = earlier.filter(isPlainObject);
  if (rows.length === 0) return undefined;
  let merged: Record<string, unknown> | null | undefined = null;
  let fromSendBack: Set<string> | undefined = new Set();
  const candidates = new Map<string, HeldValueCandidate[]>();
  for (const row of rows) {
    const held = storedHeldReadings(row);
    const unrecorded = unrecordedReasonOf(row);
    if (!held || unrecorded) return { carried: undefined, unrecorded: unrecorded ?? 'opened_before_recording' };
    const set = held.prior_values;
    if (!isPlainObject(set)) continue;
    merged = isPlainObject(merged) ? merged : {};
    // The triggering save's fields are in every set of the approval, so a name
    // recorded on any of them joined at a send-back.
    const names = held.prior_values_from_send_back;
    if (!isFieldNameList(names)) fromSendBack = undefined;
    else for (const f of names) fromSendBack?.add(f);
    const readAt = typeof held.send_back_read_at === 'string' ? Date.parse(held.send_back_read_at) : NaN;
    for (const [f, v] of Object.entries(set)) {
      if (!(f in merged)) merged[f] = v;
      const key = JSON.stringify(canonical(v ?? null));
      const list = candidates.get(f) ?? [];
      let candidate = list.find((c) => c.key === key);
      if (!candidate) {
        candidate = { value: v, key, readAt: undefined };
        list.push(candidate);
        candidates.set(f, list);
      }
      // This request READ the value itself where its own send-back reading
      // holds it: the field joined the set here, at the window's close.
      const own = held.send_back_reading;
      if (Number.isFinite(readAt) && isPlainObject(own) && f in own && sameHeldValue(own[f], v)) {
        candidate.readAt = Math.min(candidate.readAt ?? Infinity, readAt);
      }
    }
  }
  if (isPlainObject(merged)) {
    for (const [f, list] of candidates) {
      // [N4] Two requests hold different values of one field only where each
      // joined it from its own revise window (side-by-side steps whose
      // windows overlap). The reading taken EARLIEST in time is the value
      // before every later change; the order the requests opened in can say
      // the opposite. Where a reading's time is not recorded, the value of the
      // request that opened first is kept.
      if (list.length < 2 || list.some((c) => c.readAt === undefined)) continue;
      merged[f] = list.reduce((a, b) => (b.readAt! < a.readAt! ? b : a)).value;
    }
  }
  return { carried: merged, ...(isPlainObject(merged) && fromSendBack ? { fromSendBack: [...fromSendBack] } : {}) };
}

/** One distinct value of a field across the approval's requests, and the earliest time a request read it itself. */
interface HeldValueCandidate {
  value: unknown;
  key: string;
  readAt: number | undefined;
}

/**
 * [R3] The column a request opening writes: the approval's held set, carried
 * from the approval's earlier requests on the same record when there are any
 * ({@link carriedPriorValues}), else taken from the triggering save; and the
 * reading of the record as this request opens.
 *
 * The approval is the run tree its root run names (`rootRunId`), else the
 * run (`runId`): the steps and the rounds of one approval share it. `stored`
 * is the record as the opening already read it as the system (`null`: it
 * could not be read); absent, it is read here. The set and the reading are
 * written each as far as it could be: a failure on one leaves the other.
 */
export async function heldReadingsAtOpening(
  engine: ApprovalEngine,
  input: {
    object: string;
    recordId: string;
    runId: string;
    rootRunId?: string | null;
    record?: unknown;
    previous?: unknown;
    stored?: unknown;
    statusField?: string | null;
    /** The approval has no earlier request, as the opening found: there is nothing to carry, and none is asked for. */
    first?: boolean;
    /** [#46497] Who the step keeps from approving, where it names anybody's field. */
    excludedUsers?: ExcludedUsers;
  },
  logger?: Logger,
): Promise<string | null> {
  const held: HeldReadings = input.excludedUsers ? { excluded_users: input.excludedUsers } : {};
  let fields: string[] | undefined;
  try {
    fields = heldFieldKindOf(engine, input.object, input.statusField);
    const scope = input.rootRunId ? { root_run_id: input.rootRunId } : { flow_run_id: input.runId };
    // Newest first, so the scan limit keeps the newest; merged oldest first.
    const earlier = input.first ? [] : await engine.find('sys_approval_request', {
      where: { object_name: input.object, record_id: input.recordId, ...scope },
      fields: ['id', 'created_at', HELD_READINGS_COLUMN],
      orderBy: [{ field: 'created_at', order: 'desc' }],
      limit: CARRY_SCAN_LIMIT,
      context: SYSTEM_CTX,
    });
    const carry = carriedPriorValues(Array.isArray(earlier) ? [...earlier].reverse() : []);
    if (!carry) {
      held.prior_values = priorValuesOf(input.record, input.previous, fields, input.statusField);
      if (held.prior_values) held.prior_values_from_send_back = [];
    } else if (carry.carried !== undefined) {
      held.prior_values = carry.carried;
      if (carry.fromSendBack) held.prior_values_from_send_back = carry.fromSendBack;
    } else {
      held.prior_values_unrecorded = carry.unrecorded ?? 'unreadable';
    }
  } catch (err: any) {
    held.prior_values_unrecorded = 'unreadable';
    logger?.warn?.('[approvals] the request opened without its prior values: they could not be read', {
      object: input.object, recordId: input.recordId, error: err?.message ?? String(err),
    });
  }
  try {
    const stored = 'stored' in input ? input.stored : await readStored(engine, input.object, input.recordId);
    if (isPlainObject(stored)) {
      held.opening_reading = readingOf(stored, fields ?? fieldsOfRows([stored], input.statusField));
    }
  } catch (err: any) {
    logger?.warn?.('[approvals] the request opened without its opening reading: the record could not be read', {
      object: input.object, recordId: input.recordId, error: err?.message ?? String(err),
    });
  }
  return Object.keys(held).length > 0 ? JSON.stringify(held) : null;
}

/**
 * [R8] The column a send-back writes: the request's held readings with the
 * reading of the record as the revise window opens. `undefined` when nothing
 * could be read (the column is then left as it is).
 */
export async function heldReadingsAtSendBack(
  engine: ApprovalEngine,
  raw: Record<string, any>,
  statusField: string | null | undefined,
  logger?: Logger,
): Promise<string | undefined> {
  try {
    const stored = await readStored(engine, String(raw.object_name), String(raw.record_id));
    if (!isPlainObject(stored)) return undefined;
    const fields = heldFieldKindOf(engine, String(raw.object_name), statusField) ?? fieldsOfRows([stored], statusField);
    const held: HeldReadings = { ...(storedHeldReadings(raw) ?? {}) };
    held.send_back_reading = readingOf(stored, fields);
    held.send_back_read_at = new Date().toISOString();
    return JSON.stringify(held);
  } catch (err: any) {
    logger?.warn?.('[approvals] the request was sent back without a reading of its record: it could not be read', {
      request: raw?.id, error: err?.message ?? String(err),
    });
    return undefined;
  }
}

/**
 * [R8 ▲9] The column a resubmit or a recall from the revise window writes: the
 * held set grown by the fields first changed inside the window
 * ({@link grownPriorValues}). `undefined` when nothing changes or nothing
 * could be read.
 */
export async function heldReadingsAtWindowClose(
  engine: ApprovalEngine,
  raw: Record<string, any>,
  statusField: string | null | undefined,
  logger?: Logger,
): Promise<string | undefined> {
  try {
    const held = storedHeldReadings(raw);
    if (!held || !isPlainObject(held.prior_values) || !held.send_back_reading) return undefined;
    const stored = await readStored(engine, String(raw.object_name), String(raw.record_id));
    if (!isPlainObject(stored)) return undefined;
    const fields = heldFieldKindOf(engine, String(raw.object_name), statusField)
      ?? fieldsOfRows([stored, held.send_back_reading], statusField);
    const grown = grownPriorValues(held.prior_values, held.send_back_reading, stored, fields);
    if (!isPlainObject(grown) || grown === held.prior_values) return undefined;
    const before = held.prior_values;
    const next: HeldReadings = { ...held, prior_values: grown };
    // Names not recorded so far stay not recorded: an earlier window may have grown the set.
    if (isFieldNameList(held.prior_values_from_send_back)) {
      next.prior_values_from_send_back = [
        ...held.prior_values_from_send_back,
        ...Object.keys(grown).filter((f) => !(f in before)),
      ];
    }
    return JSON.stringify(next);
  } catch (err: any) {
    logger?.warn?.('[approvals] the revise window closed without growing the prior values: the record could not be read', {
      request: raw?.id, error: err?.message ?? String(err),
    });
    return undefined;
  }
}
