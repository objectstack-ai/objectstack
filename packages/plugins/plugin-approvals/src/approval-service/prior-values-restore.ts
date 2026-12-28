// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0019 amendment R1, R4, R5, R7, #40399] The restore: a request that ends
 * without its approval puts the record back to its values before the save
 * that started the approval.
 *
 * {@link restorePriorValues} is called by the approvals service at each
 * transition R1 names, with the status mirror's write of that transition and
 * before the run is resumed or cancelled: a reject at any step (an approver,
 * the revision limit's automatic reject, an escalation's `auto_reject`), a
 * recall (the submitter's, an administrator's override, a recall from the
 * revise window) and an approval the platform abandons (the dead-run sweep,
 * the close of a request whose run the engine ended, an approval abandoned
 * between two steps). Never on an approve, a send-back or a cancel.
 *
 * What it writes (R4): every field of the approval's held set, at its value
 * before that save ([#46056] also one first changed in a revise window, whose
 * held value is the send-back's: `values-before-save.ts`), with three
 * exceptions, each recorded:
 *  - a value that MOVED: the field no longer holds what the record held as
 *    the request opened (its `opening_reading`). Tested for every request
 *    closed while `pending` and for an abandonment with no request open,
 *    whatever `lockRecord` says; not for a recall from the revise window;
 *  - a CLOSED value (R7): a prior value the object declares closed for that
 *    field (`closedStates`) is never written;
 *  - a value ALREADY THERE: not written, and counted as put back.
 * [#46056] A number, its unit or currency and the factor of that unit are one
 * value where the unit has to go back: all are put back, or, where one of them
 * moved, is closed or is locked, none is, and each is recorded with that reason.
 * The comparisons are on canonical values (`stored-value-equality.ts`), so a
 * value a driver hands back in another spelling neither reads as moved nor is
 * written again.
 *
 * How it writes: one update of the record, in the context the status mirror
 * writes under (the person who rejected or recalled, as the system; the
 * system alone for the platform). The pending-approval lock and a closed
 * state do not bind that context; no rule and no hook of the app is set
 * aside, and `skipTriggers` is not set. The write is marked as the
 * approval's own (R4 ▲5): it carries the request's id and the approval's own
 * flow, read off its root run, so the record-change trigger does not start
 * that flow off it; every other flow sees an ordinary update. **No edit
 * lands unseen between the moved-value read and the write**: the update is CONDITIONAL on what was
 * read (compare-and-set): it names the row by id AND by its `updated_at`
 * stamp as read (or, on an object without the stamp, by the values read of
 * the fields it writes, a number with its whole group). An edit in between changes the stamp, the update
 * matches no row, and the restore reads the record again and decides again.
 * Without the stamp, a field whose value as read is not a primitive (JSON,
 * an array) cannot be named in the condition: the restore then writes
 * nothing and ends refused, saying why, rather than write it unguarded.
 * [#46056] A write that holds a number and its unit is strict where a
 * `readonlyWhen` stands on one of them: the engine then refuses the write that
 * would lose one, and the restore decides again without that number and unit.
 * It does so too where the engine refuses the unit, one retired since: such a
 * unit is like a closed value.
 *
 * A refusal undoes nothing (R4 ▲6): the transition stands, no field is put
 * back, and the refusal is recorded. After a write that landed,
 * the record is read again and compared with the prior values: a field that
 * does not hold its prior value (a `readonlyWhen` that holds drops the value
 * without refusing) is recorded as not landed.
 *
 * What it reads: the approval's set as stored, with the system read
 * (`carriedPriorValues` over every request of the approval), and, where other
 * approvals overlap it on the record, theirs (`overlapping-approvals.ts`),
 * never the shape
 * a reader is served. A set that is not recorded restores nothing, from no
 * guess, and the outcome says why (N8).
 *
 * What it tells (R5): one `restore` row on the request's trail with no actor,
 * the fields put back and skipped with their reasons in `restore_outcome`,
 * on a refusal a fixed sentence in `comment`; and the outcome, which the caller hands
 * to the person at the door, or, where nobody is, to the administrators
 * (`restore-refused-notice.ts`). A request that holds no prior values, or an
 * empty set, leaves no row and answers no outcome. No verb runs a restore
 * again: a request whose trail already holds a `restore` row is not restored
 * twice.
 *
 * A leaf module: it imports nothing from `../approval-service.ts`.
 */

import type {
  ApprovalRestoreOutcome,
  ApprovalRestoreSkipReason,
} from '@objectstack/spec/contracts';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import { HELD_READINGS_COLUMN } from '../payload-redaction-middleware.js';
import {
  carriedPriorValues,
  grownPriorValues,
  heldFieldKindOf,
  storedHeldReadings,
} from './held-readings-store.js';
import { uid } from './ids.js';
import type { ApprovalEngine, ApprovalServiceOptions } from './options.js';
import { overlappingApprovals, requestsOnRecordOf, type RequestsOnRecord } from './overlapping-approvals.js';
import { parseJson } from './parse-json.js';
import { fieldTypesOf, sameFieldValue, type FieldValueDef } from './stored-value-equality.js';
import { byTime, inputsOf, putBackOf, unitGroupsOf, withUnits, type Moment, type PutBack, type PutBackSet, type Together, type UnitGroup } from './values-before-save.js';

/** The `sys_approval_action` column a `restore` row records its fields in. */
export const RESTORE_OUTCOME_COLUMN = 'restore_outcome';

/** The audit kind of the restore's row. */
export const RESTORE_ACTION_KIND = 'restore';

/** How many times a restore whose conditional update met an edit reads and decides again. */
const RESTORE_ATTEMPTS = 3;

/** How many requests of one approval the restore reads its set from (the newest). */
const APPROVAL_SCAN_LIMIT = 500;

type Logger = ApprovalServiceOptions['logger'];

const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  v !== null && typeof v === 'object' && !Array.isArray(v);

/** What the restore needs of the approvals service. */
export interface PriorValuesRestoreHost {
  readonly engine: ApprovalEngine;
  readonly logger?: Logger;
  readonly systemContext: ExecutionContext;
  now(): string;
  /** The audit row as every row of the trail is written (`ApprovalDisplay.actionRow`). */
  actionRow(request: any, row: Record<string, unknown>): Promise<Record<string, unknown>>;
  /** The context the status mirror writes under for `actorId` (the system's for `null`). `live` is the record as just read. */
  writeContext(
    object: string, recordId: string, actorId: string | null, requestOrg: string | null, live: Record<string, unknown>,
  ): Promise<ExecutionContext>;
  /** The values `object` declares closed on `field` (`closedStates[field]`). */
  closedValuesOf(object: string, field: string): string[];
  /**
   * The flow a run ran (`ExecutionLog.flowName`, through the automation
   * engine's `getRun`); `undefined` where the run cannot be read.
   */
  flowNameOfRun?(runId: string): Promise<string | undefined>;
}

/** One transition's restore. */
export interface RestoreAt {
  /**
   * The request whose end restores, as it now stands (its held column after
   * any growth the transition wrote): the request that closed, or, where the
   * platform abandons an approval with no request open, its latest request.
   */
  readonly request: Record<string, any>;
  /**
   * Make the moved-value test: a request closed while `pending`, and an
   * abandonment with no request open (against the latest request's opening
   * reading). Not on a recall from the revise window (R8 ▲9).
   */
  readonly movedTest: boolean;
  /** The person who rejected or recalled; `null` where the platform did. */
  readonly actorId: string | null;
  /**
   * This call moved the request on from `pending` itself, by the conditional
   * update of its row. A restore is made as a request ends, so the trail of
   * one that was `pending` until now holds no `restore` row, and it is not
   * asked for.
   */
  readonly claimedFromPending?: boolean;
}

/** The field-keyed record of a restore, as `restore_outcome` stores it. */
export type RestoreFieldOutcomes = Record<string, 'restored' | ApprovalRestoreSkipReason>;

/** Whether `request`'s node switches the restore off (`restorePriorValues: false`); read on the request's own node snapshot. */
export function restoreSwitchedOff(request: Record<string, any>): boolean {
  const config = parseJson<Record<string, unknown>>(request?.node_config_json, {});
  return isPlainObject(config) && config.restorePriorValues === false;
}

/**
 * The requests of `request`'s approval on its record, oldest first: those of
 * the record's requests as `read`, or, where the record has more than that
 * read took, read by themselves as the system.
 */
async function approvalRequests(host: PriorValuesRestoreHost, request: Record<string, any>, read: RequestsOnRecord): Promise<Record<string, any>[]> {
  const scope = request.root_run_id
    ? { root_run_id: request.root_run_id }
    : request.flow_run_id ? { flow_run_id: request.flow_run_id } : { id: request.id };
  const [column, key] = Object.entries(scope)[0];
  const rows = !read.partial ? read.rows.filter((r) => String(r[column] ?? '') === String(key)) : await host.engine.find('sys_approval_request', {
    where: { object_name: request.object_name, record_id: request.record_id, ...scope },
    fields: ['id', 'created_at', 'payload_json', HELD_READINGS_COLUMN],
    orderBy: [{ field: 'created_at', order: 'desc' }],
    limit: APPROVAL_SCAN_LIMIT,
    context: host.systemContext,
  });
  const list = Array.isArray(rows) ? [...rows].reverse() : [];
  // The closing request as it now stands, never as an earlier read had it.
  const own = list.findIndex((r: any) => String(r?.id) === String(request.id));
  if (own >= 0) list[own] = { ...(list[own] as object), [HELD_READINGS_COLUMN]: request[HELD_READINGS_COLUMN] };
  else list.push(request);
  return list;
}

async function readRecord(host: PriorValuesRestoreHost, object: string, recordId: string): Promise<Record<string, any> | undefined> {
  const rows = await host.engine.find(object, { where: { id: recordId }, limit: 1, context: host.systemContext });
  const row = Array.isArray(rows) ? rows[0] : rows;
  return isPlainObject(row) ? row : undefined;
}

async function hasRestoreRow(host: PriorValuesRestoreHost, requestId: string): Promise<boolean> {
  const rows = await host.engine.find('sys_approval_action', {
    where: { request_id: requestId, action: RESTORE_ACTION_KIND }, fields: ['id'], limit: 1, context: host.systemContext,
  });
  return Array.isArray(rows) && rows.length > 0;
}

/** The decision for one reading of the record: what to write, and what each field becomes. */
function decide(
  prior: PutBackSet,
  /** The fields that are put back together or not at all. */
  together: readonly Together[],
  live: Record<string, any>,
  moved: (field: string) => boolean,
  types: Record<string, FieldValueDef>,
  closed: (field: string) => string[],
  /** Fields a write was refused for, since a `readonlyWhen` holds on them. */
  locked: ReadonlySet<string>,
  /** Fields a write was refused for, since their unit is not taken any more. */
  refused: ReadonlySet<string>,
): { write: Record<string, unknown>; fields: RestoreFieldOutcomes } {
  const write: Record<string, unknown> = {};
  const fields: RestoreFieldOutcomes = {};
  const isClosed = (field: string) => prior[field].value != null && closed(field).includes(String(prior[field].value));
  const there = (field: string) => sameFieldValue(types[field], live[field], prior[field].value);
  // What one member of a group cannot do, none does.
  const verdicts = new Map(together.map((group): [Together, ApprovalRestoreSkipReason | undefined] => [group,
    group.fields.some((f) => (isClosed(f) || refused.has(f)) && !there(f)) ? 'closed_value'
      // A member that somebody changed is theirs, also where it reads its prior value.
      : group.stays || group.fields.some(moved) ? 'moved'
        : [...group.fields, ...Object.keys(group.beside)].some((f) => locked.has(f)) ? 'not_landed' : undefined]));
  for (const [field, { value }] of Object.entries(prior)) {
    const group = together.find((one) => one.fields.includes(field) || one.outputs.includes(field));
    const skipped = group ? verdicts.get(group)
      : isClosed(field) || (refused.has(field) && !there(field)) ? 'closed_value'
        : !there(field) && moved(field) ? 'moved' : undefined;
    if (skipped) {
      fields[field] = skipped;
      continue;
    }
    if (!there(field)) write[field] = value;
    fields[field] = 'restored';
  }
  for (const { fields: members, beside } of together) if (members.some((f) => f in write)) Object.assign(write, { ...beside, ...write });
  return { write, fields };
}

/**
 * The guard a conditional update names its row by, beside the id: the stamp
 * as read, else the written fields as read, each number with its unit and each
 * unit with its numbers; `undefined` where there is no stamp and a value of
 * these as read is not a primitive, which no condition can name.
 */
function guardOf(live: Record<string, any>, write: Record<string, unknown>, units: readonly UnitGroup[]): Record<string, unknown> | undefined {
  if (live.updated_at != null) return { updated_at: live.updated_at };
  const guard: Record<string, unknown> = {};
  const beside = units.map(inputsOf).filter((members) => members.some((f) => f in write)).flat();
  for (const field of new Set([...Object.keys(write), ...beside])) {
    const v = live[field];
    if (v === null || v === undefined || ['string', 'number', 'boolean'].includes(typeof v)) guard[field] = v ?? null;
    else return undefined;
  }
  return guard;
}

/**
 * The engine's refusals of a number in its unit or currency, each naming the
 * field: a retired unit, an unknown one, none, one of another dimension, one
 * with no factor; no currency, one with no exchange rate, no home currency.
 */
const UNIT_REFUSALS: ReadonlySet<unknown> = new Set([
  'ERR_UNIT_CODE_RETIRED', 'ERR_UNIT_CODE_UNKNOWN', 'ERR_UNIT_CODE_REQUIRED', 'ERR_UNIT_DIMENSION_MISMATCH', 'ERR_UNIT_FACTOR_MISSING',
  'ERR_CURRENCY_CODE_REQUIRED', 'ERR_EXCHANGE_RATE_MISSING', 'ERR_HOME_CURRENCY_UNSET',
]);

/** The fields of `object` that a write refused for a unit cannot write: the unit and all the numbers in it. */
function unitFieldsRefusedBy(err: any, object: string, units: readonly UnitGroup[]): string[] {
  if (!UNIT_REFUSALS.has(err?.code) || err.object !== object || typeof err.field !== 'string') return [];
  const members = units.map((g) => [...inputsOf(g), ...g.numbers.flatMap((n) => n.outputs)]).filter((all) => all.includes(err.field)).flat();
  return [err.field, ...members];
}

/** The fields a strict write was refused for, since a `readonlyWhen` holds on them (`ERR_READONLY_FIELD_REJECTED`). */
function lockedFieldsOf(err: any): string[] {
  return err?.code === 'ERR_READONLY_FIELD_REJECTED' && Array.isArray(err.fields) ? err.fields.filter((f: unknown): f is string => typeof f === 'string') : [];
}

/**
 * [N1] Why a restore was refused: `app`, a rule or a hook of the app refused
 * the write; or one of the platform's three causes, none of which a rule or a
 * hook of the app has any part in: `unreadable`, the record could not be
 * read; `kept_changing`, it kept changing through every attempt; `unguarded`,
 * a write {@link guardOf} cannot condition, which is not issued.
 */
export type RestoreRefusalCause = 'app' | 'unreadable' | 'kept_changing' | 'unguarded';

/**
 * The outcome's `refusal` for each platform cause: the platform's own
 * sentence, as the answer and the administrators' notice carry it. A refusal
 * by a rule or a hook of the app carries that refusal's own message instead.
 */
export const RESTORE_PLATFORM_REFUSALS: Readonly<Record<Exclude<RestoreRefusalCause, 'app'>, string>> = Object.freeze({
  unreadable: 'the record could not be read',
  kept_changing: 'the record kept changing while it was being put back',
  unguarded:
    'the record has no updated_at stamp and a field to put back holds a value no condition can name, so it was not written unguarded',
});

/** The cause of a refused outcome, read off its `refusal` ({@link RESTORE_PLATFORM_REFUSALS}); `app` for any other. */
export function restoreRefusalCause(refusal: string | undefined): RestoreRefusalCause {
  for (const [cause, sentence] of Object.entries(RESTORE_PLATFORM_REFUSALS)) {
    if (refusal === sentence) return cause as RestoreRefusalCause;
  }
  return 'app';
}

/**
 * The outcome a written trail row and the answer carry, from the field record
 * as the read-back left it: `restored` only where a field holds its prior
 * value, so a write the read-back finds landed nowhere answers `unchanged`.
 */
function outcomeOf(fields: RestoreFieldOutcomes, refusal?: string): ApprovalRestoreOutcome {
  const restored = Object.entries(fields).filter(([, o]) => o === 'restored').map(([f]) => f);
  const skipped = Object.entries(fields)
    .filter(([, o]) => o !== 'restored')
    .map(([field, reason]) => ({ field, reason: reason as ApprovalRestoreSkipReason }));
  if (refusal !== undefined) return { status: 'refused', restored: [], skipped, refusal };
  return { status: restored.length > 0 ? 'restored' : 'unchanged', restored, skipped };
}

/*
 * STORED TEXT — the sentences below, and the parts the app's sentence is
 * built from, are a stored format, not wording. {@link restoreRefusedNoteText}
 * writes one of them once, as a refused `restore` row's `comment`; on every
 * read of the trail, for rows of any age, {@link restoreRefusalCauseOfNote}
 * and {@link restoreRefusedRuleOfNote} read the row's cause and rule back off
 * that stored sentence (the actions route's `restore_refused_cause` and
 * `restore_refused_rule`, the activity feed's refused entries). Rewording one
 * in place changes what every row already stored answers: a row holding the
 * old platform sentence then reads `app`, and a row holding the old app head
 * or rule wrapping loses its rule. A new wording is a change of stored
 * format: the readers keep reading every sentence a release has written.
 * The test pinning this format (a ledger of every sentence written, in
 * `prior-values-restore-40399.test.ts`) fails on any rewording.
 */

/** [N1] A refused `restore` row's fixed `comment` for each platform cause. STORED TEXT (above). */
const RESTORE_PLATFORM_REFUSED_NOTES:Readonly<Record<Exclude<RestoreRefusalCause, 'app'>, string>> = Object.freeze({
  unreadable: 'The values before submission were not put back: the record could not be read.',
  kept_changing: 'The values before submission were not put back: the record kept changing through three attempts.',
  unguarded:
    'The values before submission were not put back: the record has no updated_at stamp and a value to put back '
    + 'is one no condition can name, so it was not written unguarded.',
});

/** The app-refusal sentence of {@link restoreRefusedNoteText}, up to its optional rule. STORED TEXT (above). */
const APP_REFUSED_NOTE_HEAD = 'The values before submission were not put back: the write was refused';
/** What wraps the rule's name in that sentence, when the refusal names one. STORED TEXT (above). */
const APP_REFUSED_NOTE_RULE_OPEN = " by rule '";
const APP_REFUSED_NOTE_RULE_CLOSE = "'";

/**
 * A refused `restore` row's English `comment`: a fixed sentence for its
 * cause, never the refusal's message. For a refusal by the app, the rule's
 * name only where the refusal names one (`constraint.rule`); [N1] each
 * platform cause has its own sentence, which names no rule.
 */
export function restoreRefusedNoteText(err?: any, cause: RestoreRefusalCause = 'app'): string {
  if (cause !== 'app') return RESTORE_PLATFORM_REFUSED_NOTES[cause];
  const rule = [err?.constraint, ...(Array.isArray(err?.fields) ? err.fields : []).map((f: any) => f?.constraint)].find((c) => typeof c?.rule === 'string' && c.rule)?.rule;
  return `${APP_REFUSED_NOTE_HEAD}${rule ? `${APP_REFUSED_NOTE_RULE_OPEN}${rule}${APP_REFUSED_NOTE_RULE_CLOSE}` : ''}.`;
}

/**
 * [N1] The cause of a refused `restore` row, read off its stored `comment`
 * ({@link restoreRefusedNoteText}); `undefined` for a row that carries none
 * (a restore that was not refused).
 */
export function restoreRefusalCauseOfNote(comment: unknown): RestoreRefusalCause | undefined {
  if (typeof comment !== 'string' || !comment.trim()) return undefined;
  for (const [cause, note] of Object.entries(RESTORE_PLATFORM_REFUSED_NOTES)) {
    if (comment === note) return cause as RestoreRefusalCause;
  }
  return 'app';
}

/**
 * The rule a refused `restore` row's app refusal names, read off its stored
 * `comment` as {@link restoreRefusedNoteText} wrote it; `undefined` for a row
 * not refused by the app, or refused by one that named no rule.
 */
export function restoreRefusedRuleOfNote(comment: unknown): string | undefined {
  if (restoreRefusalCauseOfNote(comment) !== 'app') return undefined;
  const open = `${APP_REFUSED_NOTE_HEAD}${APP_REFUSED_NOTE_RULE_OPEN}`;
  const close = `${APP_REFUSED_NOTE_RULE_CLOSE}.`;
  const note = comment as string;
  if (!note.startsWith(open) || !note.endsWith(close)) return undefined;
  const rule = note.slice(open.length, note.length - close.length);
  return rule || undefined;
}

/**
 * [R4 ▲5] The approval's own flow: the flow the triggering save started,
 * which is the flow of the approval's root run, read through the automation
 * engine as the restore is written (the request keeps the root run's id, not
 * its flow). `undefined` where the request names no root run or the run
 * cannot be read: then the restore holds back no flow, and says so.
 */
async function ownFlowOf(
  host: PriorValuesRestoreHost,
  request: Record<string, any>,
  log: Record<string, unknown>,
): Promise<string | undefined> {
  const root = String(request.root_run_id ?? '');
  if (!root || !host.flowNameOfRun) return undefined;
  let flow: string | undefined;
  try {
    flow = await host.flowNameOfRun(root);
  } catch (err: any) {
    host.logger?.warn?.('[approvals] the approval\'s own flow could not be read off its root run: the restore holds back no flow, and may start a run of it', {
      ...log, rootRun: root, error: err?.message ?? String(err),
    });
    return undefined;
  }
  if (!flow) {
    host.logger?.warn?.('[approvals] the approval\'s root run names no flow: the restore holds back no flow, and may start a run of it', {
      ...log, rootRun: root,
    });
  }
  return flow || undefined;
}

/**
 * [R4 ▲5] `context` marked as the approval's own write: the restore of
 * `requestId`, and the approval's own flow beside it, which the record-change
 * trigger does not start off this write. Provenance, not authorization: the
 * mark grants nothing, and the engine surfaces it only from the system
 * context the restore writes under, on this write alone.
 */
function markedAsOwnWrite(context: ExecutionContext, requestId: string, ownFlow: string | undefined): ExecutionContext {
  return {
    ...context,
    approvalRestoreRequestId: requestId,
    ...(ownFlow ? { approvalRestoreFlowName: ownFlow } : {}),
  };
}

/**
 * Restore the record of `at.request` (see the header). Answers the outcome,
 * or `undefined` where the transition restores nothing: the node switches the
 * restore off, or the request holds no prior values or an empty set, and no
 * other approval left it a field; or a `restore` row is already on its trail.
 */
export async function restorePriorValues(
  host: PriorValuesRestoreHost,
  at: RestoreAt,
): Promise<ApprovalRestoreOutcome | undefined> {
  const request = at.request;
  const requestId = String(request.id ?? '');
  const object = String(request.object_name ?? '');
  const recordId = String(request.record_id ?? '');
  const log = { request: requestId, object, record: recordId };
  if (!requestId || !object || !recordId) return undefined;

  let prior: Record<string, unknown> | null | undefined;
  /** The approval's requests, oldest first, where its own set is read. */
  let requests: Record<string, any>[] = [];
  /** What the approvals beside it read of the record. */
  let beside: readonly Moment[] = [];
  /** What to put back, where that is not its own set alone. */
  let overlap: ((live: Record<string, unknown>) => PutBack) | undefined;
  /** The answer where the approval's own set is not recorded and nothing else is put back. */
  let unrecorded: ApprovalRestoreOutcome | undefined;
  try {
    if (!at.claimedFromPending && await hasRestoreRow(host, requestId)) return undefined;
    const onRecord = await requestsOnRecordOf(host, request);
    const others = await overlappingApprovals(host, request, onRecord);
    beside = others?.readings ?? [];
    overlap = others?.valuesFor;
    // The switch is the node's own (R6): the fields of an approval that left
    // them to this one are put back all the same.
    if (!restoreSwitchedOff(request)) {
      requests = await approvalRequests(host, request, onRecord);
      const carry = carriedPriorValues(requests);
      if (!carry || carry.carried === undefined) {
        const notRecorded = carry?.unrecorded ?? 'opened_before_recording';
        host.logger?.warn?.('[approvals] the request ended without its approval and its prior values are not recorded: its own changes were not put back', {
          ...log, reason: notRecorded,
        });
        unrecorded = { status: 'not_recorded', restored: [], skipped: [], notRecorded };
      }
      prior = carry?.carried;
    }
  } catch (err: any) {
    host.logger?.warn?.('[approvals] the request ended without its approval and its prior values could not be read: the record was not put back', {
      ...log, error: err?.message ?? String(err),
    });
    return { status: 'not_recorded', restored: [], skipped: [], notRecorded: 'unreadable' };
  }
  if (!isPlainObject(prior)) {
    if (!overlap) return unrecorded;
    prior = {};
  }

  const held = storedHeldReadings(request) ?? {};
  // [N7] Only a request that ends in its revise window can grow its set (R8
  // ▲9). Any other request with an empty set restores nothing, known before
  // the record is read: no row, no outcome, no notice.
  const inWindow = request.status === 'returned' && !!held.send_back_reading;
  if (!overlap && !inWindow && Object.keys(prior).length === 0) return undefined;
  const config = parseJson<Record<string, unknown>>(request.node_config_json, {});
  const statusField = typeof config?.approvalStatusField === 'string' ? config.approvalStatusField : null;
  const types = fieldTypesOf(host.engine, object);
  const closedCache = new Map<string, string[]>();
  const closed = (field: string): string[] => {
    if (!closedCache.has(field)) closedCache.set(field, host.closedValuesOf(object, field));
    return closedCache.get(field)!;
  };

  const units = unitGroupsOf(host.engine, object, statusField);
  const openedAt = Date.parse(String(requests[0]?.created_at ?? request.created_at));
  const opening = held.opening_reading;
  const { fields: declared } = (host.engine.getSchema?.(object) ?? {}) as { fields?: Record<string, { readonlyWhen?: unknown } | undefined> };
  const unitMembers = new Set(units.flatMap(inputsOf));
  const locked = new Set<string>();
  const refused = new Set<string>();
  /** A lock on a number or its unit is asked for by the write itself. */
  let strict = true;

  let fields: RestoreFieldOutcomes = {};
  // The set the last decision was made on: the held set, grown in the window.
  let set: PutBackSet = {};
  let wrote = false;
  let refusal: string | undefined;
  let refusalCause: RestoreRefusalCause = 'app';
  let refusedBy: unknown;
  let context: ExecutionContext | undefined;
  try {
    for (let attempt = 1; ; attempt++) {
      // A read that throws is the platform's cause too: no rule or hook of
      // the app refused a write that was never issued.
      const live = await readRecord(host, object, recordId).catch(() => undefined);
      if (!live) {
        refusalCause = 'unreadable';
        refusal = RESTORE_PLATFORM_REFUSALS.unreadable;
        break;
      }
      // [R8 ▲9] A request that ends in its revise window grows the set by the
      // window's first changes, as a recall from the window grew it.
      let putBack: PutBack;
      if (overlap) {
        putBack = overlap(live);
      } else {
        const kind = heldFieldKindOf(host.engine, object, statusField) ?? Object.keys(live);
        const own = (inWindow && grownPriorValues(prior, held.send_back_reading, live, kind)) || prior;
        putBack = putBackOf(requests, own, openedAt, Object.keys(own).filter((f) => !(f in prior!)));
        putBack = { ...putBack, readings: [...putBack.readings, ...beside].sort(byTime) };
      }
      // [R5] An empty set (the save changed only the status mirror field or
      // stamped fields) restores nothing: no row, no outcome.
      if (Object.keys(putBack.set).length === 0) return unrecorded;
      // No reading of the field as the request opened: a change since cannot be
      // told apart, so it is not discarded.
      const moved = (field: string) =>
        at.movedTest && (!opening || !(field in opening) || !sameFieldValue(types[field], live[field], opening[field]));
      const paired = withUnits(putBack, live, units, (f, a, b) => sameFieldValue(types[f], a, b), moved);
      set = paired.set;
      const decided = decide(set, paired.together, live, moved, types, closed, locked, refused);
      fields = decided.fields;
      if (Object.keys(decided.write).length === 0) break;
      const guard = guardOf(live, decided.write, units);
      if (!guard) {
        refusalCause = 'unguarded';
        refusal = RESTORE_PLATFORM_REFUSALS.unguarded;
        break;
      }
      const lockable: boolean = strict && paired.together.some((one) => [...one.fields, ...Object.keys(one.beside)].some((f) => f in decided.write && declared?.[f]?.readonlyWhen));
      // Asked once, off the first reading, for every attempt.
      context ??= markedAsOwnWrite(
        await host.writeContext(object, recordId, at.actorId, request.organization_id ?? null, live),
        requestId,
        await ownFlowOf(host, request, log),
      );
      let changed: unknown;
      try {
        changed = await host.engine.update(object, decided.write, {
          where: { id: recordId, ...guard }, multi: true, context, ...(lockable ? { strictReadonlyWrites: true } : {}),
        });
      } catch (err: any) {
        const ofUnit = unitFieldsRefusedBy(err, object, units).filter((f) => !refused.has(f));
        if (ofUnit.length > 0) {
          for (const f of ofUnit) refused.add(f);
          attempt -= 1;
          continue;
        }
        const found: string[] = lockable ? lockedFieldsOf(err) : [];
        if (found.length === 0) throw err;
        // Locked fields outside a group are left out by the write itself, and read back as not landed.
        const members: string[] = found.filter((f) => unitMembers.has(f) && !locked.has(f));
        strict = members.length > 0;
        for (const f of members) locked.add(f);
        attempt -= 1;
        continue;
      }
      if (typeof changed !== 'number' || changed > 0) {
        wrote = true;
        break;
      }
      if (attempt >= RESTORE_ATTEMPTS) {
        refusalCause = 'kept_changing';
        refusal = RESTORE_PLATFORM_REFUSALS.kept_changing;
        break;
      }
      strict = true;
    }
  } catch (err: any) {
    refusalCause = 'app';
    refusal = String(err?.message ?? err);
    refusedBy = err;
  }

  if (refusal !== undefined) {
    for (const [f, o] of Object.entries(fields)) if (o === 'restored') delete fields[f];
    host.logger?.warn?.('[approvals] the record was not put back to its values before submission: the write was refused; the request keeps its outcome', {
      ...log, error: refusal,
    });
  } else if (wrote) {
    try {
      const after = await readRecord(host, object, recordId);
      for (const [field, { value }] of Object.entries(set)) {
        if (fields[field] !== 'restored') continue;
        if (!after || !sameFieldValue(types[field], after[field], value)) fields[field] = 'not_landed';
      }
    } catch (err: any) {
      host.logger?.warn?.('[approvals] the restored record could not be read back: what landed is not checked', {
        ...log, error: err?.message ?? String(err),
      });
    }
  }

  const outcome = outcomeOf(fields, refusal);
  try {
    await host.engine.insert('sys_approval_action', await host.actionRow(request, {
      id: uid('aact'),
      request_id: requestId, organization_id: request.organization_id ?? null,
      step_name: request.flow_node_id ?? request.current_step ?? null, step_index: 0,
      action: RESTORE_ACTION_KIND,
      // The platform wrote it: the row above carries who rejected or recalled.
      actor_id: null,
      comment: refusal !== undefined ? restoreRefusedNoteText(refusedBy, refusalCause) : null,
      [RESTORE_OUTCOME_COLUMN]: JSON.stringify(fields),
      created_at: host.now(),
    }), { context: host.systemContext });
  } catch (err: any) {
    host.logger?.warn?.('[approvals] the restore was not recorded on the request\'s trail', {
      ...log, error: err?.message ?? String(err),
    });
  }
  return outcome;
}

/** A stored `restore_outcome` value, parsed; `undefined` for anything else. */
export function storedRestoreFields(raw: unknown): RestoreFieldOutcomes | undefined {
  const parsed = parseJson<unknown>(raw, undefined);
  return isPlainObject(parsed) ? (parsed as RestoreFieldOutcomes) : undefined;
}

/**
 * [ADR-0019 amendment R5] Whether a restore whose stored record is `fields`
 * put back no field: none of its members is `restored`. The one reading of
 * "nothing was put back", for the activity feed's `unchanged` entry and the
 * actions route's `restore_unchanged` alike.
 */
export function restorePutBackNothing(fields: RestoreFieldOutcomes): boolean {
  return !Object.values(fields).includes('restored');
}

/** The field-keyed record of an outcome: each field it names, with what became of it. */
export function restoreFieldsOfOutcome(outcome: ApprovalRestoreOutcome): RestoreFieldOutcomes {
  const fields: RestoreFieldOutcomes = {};
  for (const f of outcome.restored) fields[f] = 'restored';
  for (const s of outcome.skipped) fields[s.field] = s.reason;
  return fields;
}

/**
 * `outcome` naming only the fields `kept` holds: the reader's narrowing of
 * {@link restoreFieldsOfOutcome} (the approvals service narrows it exactly as
 * it narrows the request's prior values). A withheld field and a field never
 * held are the same absent member.
 */
export function restoreOutcomeNarrowedTo(
  outcome: ApprovalRestoreOutcome,
  kept: RestoreFieldOutcomes,
): ApprovalRestoreOutcome {
  return {
    ...outcome,
    restored: outcome.restored.filter((f) => f in kept),
    skipped: outcome.skipped.filter((s) => s.field in kept),
  };
}
