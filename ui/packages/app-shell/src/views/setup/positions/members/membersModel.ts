// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Setup → positions → a position's Members tab (objectstack#41278, epic
 * objectstack#41276 phase 1): the pure reading of the position's
 * `sys_user_position` rows, so every rule the tab draws by is pinned without
 * a render.
 *
 * What is the server's and only read here: the rows themselves, as the data
 * door serves them to this caller (`user_id`, `business_unit_id`,
 * `valid_from`, `valid_until`, `reason`, `delegated_from`, `granted_by`,
 * `created_at`). Whether a row grants anything is the resolver's
 * (`isGrantActive` in `@objectstack/core`); the status below reads the same
 * half-open window the same way, so the tab never calls a row current that the
 * resolver has stopped honouring:
 *
 *  - `valid_until` is an exclusive bound: a row is over at that instant;
 *  - `valid_from` is inclusive: a row starts at that instant;
 *  - a bound that does not parse fails the row closed (ended).
 *
 * What is decided here is presentation only: the filters and their counts, the
 * search, the end day a bound is shown as, the days left, and which of the
 * caller's picks re-use an ended row.
 *
 * And the plans of the writes (objectstack#41805, epic phase 2): an edit of a
 * row is ONE update carrying only the columns that changed, so the row keeps
 * its id, `granted_by` and `created_at`; a move to another position, and a
 * re-add of a person whose row has ended, are ONE cross-object batch
 * (`POST /batch`, always atomic): the old row is removed and the new one
 * written, or nothing is. The server judges each op of the batch on its own
 * (the delegated-administration gate, ADR-0090 D12) and a refusal names the
 * op (`failedOperation.index`), which {@link failedStepOf} turns back into the
 * step of the plan the admin is told about.
 *
 * Days are counted on the organization's calendar: the zone the session's
 * localization serves (`useLocalization().timezone`), UTC where none is known,
 * the deployment's own default. On a host that declares `viewerTimeZone` (the
 * cloud control plane, objectstack#42495) that is the viewer's zone, so the
 * day picked is the day the page shows. An end day the admin picks is inclusive, so it
 * is stored as the next day's 00:00 in that zone.
 */

import type { DelegableScope } from '@object-ui/auth';

/** The assignment object and the column that names the position by its machine name. */
export const MEMBER_OBJECT = 'sys_user_position';
export const MEMBER_POSITION_FIELD = 'position';

/** How many rows one read asks for; a longer answer is said, never hidden. */
export const MEMBER_PAGE_SIZE = 1000;

/** The days within which an end date counts as "ending soon". */
export const ENDING_SOON_DAYS = 30;

const DAY_MS = 24 * 60 * 60 * 1000;

/** One `sys_user_position` row, by the columns the tab reads. */
export interface MemberRow {
  id: string;
  userId: string;
  /** The position the row assigns, by machine name. */
  position: string | null;
  organizationId: string | null;
  businessUnitId: string | null;
  /** Epoch ms; `null` when absent, `NaN` when present and unparseable. */
  validFrom: number | null;
  /** Epoch ms; `null` when absent, `NaN` when present and unparseable. */
  validUntil: number | null;
  reason: string;
  delegatedFrom: string | null;
  grantedBy: string | null;
  /** Epoch ms, or `null`. */
  createdAt: number | null;
}

/** Where a row stands on the clock. */
export type MemberStatus = 'current' | 'scheduled' | 'ended';

/** The tab's filters, in the order they are drawn. */
export const MEMBER_FILTERS = ['current', 'endingSoon', 'delegation', 'ended'] as const;
export type MemberFilter = (typeof MEMBER_FILTERS)[number];

function text(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  const s = String(value);
  return s === '' ? null : s;
}

/** A stored timestamp as epoch ms: `null` for absent, `NaN` for unparseable. */
export function epochOf(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'number') return Number.isFinite(value) ? value : Number.NaN;
  if (value instanceof Date) return value.getTime();
  if (typeof value === 'string') return Date.parse(value);
  return Number.NaN;
}

/**
 * The rows of a `find()` answer, read as `QueryResult` declares them (`data`);
 * a row without an id or a user is not an assignment the tab can act on.
 */
export function memberRowsOf(res: unknown): MemberRow[] {
  const data = Array.isArray(res) ? res : (res as { data?: unknown } | null)?.data;
  if (!Array.isArray(data)) return [];
  const out: MemberRow[] = [];
  for (const raw of data) {
    const r = raw as Record<string, unknown> | null;
    const id = text(r?.id);
    const userId = text(r?.user_id);
    if (!r || !id || !userId) continue;
    out.push({
      id,
      userId,
      position: text(r[MEMBER_POSITION_FIELD]),
      organizationId: text(r.organization_id),
      businessUnitId: text(r.business_unit_id),
      validFrom: epochOf(r.valid_from),
      validUntil: epochOf(r.valid_until),
      reason: typeof r.reason === 'string' ? r.reason.trim() : '',
      delegatedFrom: text(r.delegated_from),
      grantedBy: text(r.granted_by),
      createdAt: epochOf(r.created_at),
    });
  }
  return out;
}

/** Did the server hold more rows than this answer carries? */
export function truncatedAnswer(res: unknown, count: number): boolean {
  if (!Array.isArray(res)) {
    const r = res as { hasMore?: unknown; total?: unknown } | null;
    if (r?.hasMore === true) return true;
    if (typeof r?.total === 'number' && r.total > count) return true;
  }
  return count >= MEMBER_PAGE_SIZE;
}

/** The row's standing at `nowMs`, read as the resolver reads the window (module doc). */
export function statusOf(row: Pick<MemberRow, 'validFrom' | 'validUntil'>, nowMs: number): MemberStatus {
  if (row.validUntil !== null && !(nowMs < row.validUntil)) return 'ended';
  if (row.validFrom !== null && !(nowMs >= row.validFrom)) {
    // An unparseable start grants nothing, ever.
    return Number.isNaN(row.validFrom) ? 'ended' : 'scheduled';
  }
  return 'current';
}

/** Whether a row still holds (or will hold) the position: everything not ended. */
export function isHolding(row: Pick<MemberRow, 'validFrom' | 'validUntil'>, nowMs: number): boolean {
  return statusOf(row, nowMs) !== 'ended';
}

// ── The organization's calendar ──────────────────────────────────────

/** The zone days are counted in: the served one when the runtime knows it, else UTC. */
export function calendarZone(timezone: string | undefined | null): string {
  if (!timezone) return 'UTC';
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: timezone });
    return timezone;
  } catch {
    return 'UTC';
  }
}

interface WallClock {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

function wallClockOf(ms: number, zone: string): WallClock {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: zone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(new Date(ms));
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
  return { year: get('year'), month: get('month'), day: get('day'), hour: get('hour'), minute: get('minute'), second: get('second') };
}

/** The calendar day `ms` falls on in `zone`, as `YYYY-MM-DD`. */
export function dayOf(ms: number, zone: string): string {
  const w = wallClockOf(ms, zone);
  return `${String(w.year).padStart(4, '0')}-${String(w.month).padStart(2, '0')}-${String(w.day).padStart(2, '0')}`;
}

function parseDay(day: string): { year: number; month: number; day: number } | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const d = Number(m[3]);
  const probe = new Date(Date.UTC(year, month - 1, d));
  if (probe.getUTCFullYear() !== year || probe.getUTCMonth() !== month - 1 || probe.getUTCDate() !== d) return null;
  return { year, month, day: d };
}

/** `zone`'s offset from UTC at instant `ms`, in ms (east positive). */
function zoneOffset(ms: number, zone: string): number {
  const w = wallClockOf(ms, zone);
  const asUtc = Date.UTC(w.year, w.month - 1, w.day, w.hour, w.minute, w.second);
  return asUtc - Math.floor(ms / 1000) * 1000;
}

/** The instant `day` begins (00:00) in `zone`; `null` for a day that does not parse. */
export function dayStart(day: string, zone: string): number | null {
  const d = parseDay(day);
  if (!d) return null;
  const guess = Date.UTC(d.year, d.month - 1, d.day);
  let at = guess - zoneOffset(guess, zone);
  // A second pass settles a day whose midnight sits across an offset change.
  at = guess - zoneOffset(at, zone);
  return at;
}

/** The day after `day`, as `YYYY-MM-DD`. */
export function nextDay(day: string): string | null {
  const d = parseDay(day);
  if (!d) return null;
  const next = new Date(Date.UTC(d.year, d.month - 1, d.day + 1));
  return next.toISOString().slice(0, 10);
}

/** Whole days from `from` to `to` (both `YYYY-MM-DD`); positive when `to` is later. */
export function daysBetween(from: string, to: string): number | null {
  const a = parseDay(from);
  const b = parseDay(to);
  if (!a || !b) return null;
  return Math.round((Date.UTC(b.year, b.month - 1, b.day) - Date.UTC(a.year, a.month - 1, a.day)) / DAY_MS);
}

/**
 * The `valid_until` an inclusive end day is stored as: the next day's 00:00 in
 * the organization's zone (`valid_until` is the exclusive bound). `null` for a
 * day that does not parse.
 */
export function validUntilForEndDay(day: string, zone: string): string | null {
  const after = nextDay(day);
  const at = after ? dayStart(after, zone) : null;
  return at === null ? null : new Date(at).toISOString();
}

/** The inclusive end day a stored exclusive `valid_until` is shown as. */
export function endDayOf(validUntil: number, zone: string): string {
  return dayOf(validUntil - 1, zone);
}

/**
 * Days left before a current row ends: `0` on its last day. `null` for an
 * open-ended row or one whose bound does not parse.
 */
export function daysLeft(row: Pick<MemberRow, 'validUntil'>, nowMs: number, zone: string): number | null {
  if (row.validUntil === null || Number.isNaN(row.validUntil)) return null;
  return daysBetween(dayOf(nowMs, zone), endDayOf(row.validUntil, zone));
}

/** Whether a day may be picked as an end day: today or later, on the organization's calendar. */
export function isPickableEndDay(day: string, nowMs: number, zone: string): boolean {
  const n = daysBetween(dayOf(nowMs, zone), day);
  return n !== null && n >= 0;
}

// ── Filters and search ───────────────────────────────────────────────

/** Whether `row` belongs under `filter` at `nowMs`. */
export function inFilter(row: MemberRow, filter: MemberFilter, nowMs: number, zone: string): boolean {
  const status = statusOf(row, nowMs);
  if (filter === 'ended') return status === 'ended';
  if (status === 'ended') return false;
  if (filter === 'current') return true;
  if (filter === 'delegation') return row.delegatedFrom !== null;
  const left = daysLeft(row, nowMs, zone);
  return left !== null && left <= ENDING_SOON_DAYS;
}

/** Each filter's count, as its pill shows it. */
export function filterCounts(rows: readonly MemberRow[], nowMs: number, zone: string): Record<MemberFilter, number> {
  const counts = { current: 0, endingSoon: 0, delegation: 0, ended: 0 } as Record<MemberFilter, number>;
  for (const row of rows) {
    for (const f of MEMBER_FILTERS) if (inFilter(row, f, nowMs, zone)) counts[f] += 1;
  }
  return counts;
}

/** Whether any of `haystack` contains the search text, case folded. Empty text matches all. */
export function matchesSearch(query: string, haystack: ReadonlyArray<string | null | undefined>): boolean {
  const q = query.trim().toLocaleLowerCase();
  if (!q) return true;
  return haystack.some((h) => typeof h === 'string' && h.toLocaleLowerCase().includes(q));
}

// ── Adding ───────────────────────────────────────────────────────────

/**
 * The person's rows in the department an assignment is written for (`null`: no
 * department named). One person holds one position once in each department, and
 * at most once without one (objectstack#44073), so only these rows stand in the
 * way of a new one there.
 */
function rowsInUnit(rows: readonly MemberRow[], userId: string, unitId: string | null, organizationId: string | null): MemberRow[] {
  return rows.filter(
    (r) => r.userId === userId && r.businessUnitId === unitId && (organizationId === null || r.organizationId === organizationId),
  );
}

/** Whether `userId` still holds (or will hold) the position these rows assign, in that department. */
export function holdsInUnit(
  rows: readonly MemberRow[],
  userId: string,
  unitId: string | null,
  organizationId: string | null,
  nowMs: number,
): boolean {
  return rowsInUnit(rows, userId, unitId, organizationId).some((r) => isHolding(r, nowMs));
}

/**
 * Whether a refused duplicate is the older rule of an upgraded database, which
 * keeps one row per person, position and organization whatever the department,
 * until the next safe schema sync or `os migrate apply` (objectstack#44073).
 * `rows` are read after the refusal: nothing stands in the chosen department,
 * so nobody was faster, and a row in another one is what was in the way.
 */
export function refusedByOneRowPerPerson(
  rows: readonly MemberRow[],
  userId: string,
  unitId: string | null,
  organizationId: string | null,
): boolean {
  const own = rows.filter((r) => r.userId === userId && (organizationId === null || r.organizationId === organizationId));
  return own.length > 0 && rowsInUnit(own, userId, unitId, organizationId).length === 0;
}

/** The person's other current or scheduled rows of the position in the organization of `row`: what they keep when `row` goes. */
export function otherHoldings(row: MemberRow, rows: readonly MemberRow[], nowMs: number): MemberRow[] {
  return rows.filter(
    (r) => r.id !== row.id && r.userId === row.userId && r.organizationId === row.organizationId && isHolding(r, nowMs),
  );
}

/** One person to add, and the ended row the add takes the place of, if any. */
export interface PlannedAddition {
  userId: string;
  /** The person's ended row of this position in the same department of the active organization: removed before the new row is written. */
  replaces: string | null;
}

/**
 * What adding `userIds` in department `unitId` (`null`: none named) writes. A
 * person who still holds the position there (a current or scheduled row) is
 * skipped: the add would do nothing. A person whose row there has ended gets a
 * fresh row in its place (the server keeps one row per person, position,
 * department and organization, so a second one would be refused): the ended row
 * is removed first, then the new row is written, so the new row's `granted_by`
 * and `created_at` name this add. A row in another department is left alone.
 */
export function planAdditions(
  userIds: readonly string[],
  rows: readonly MemberRow[],
  unitId: string | null,
  nowMs: number,
  activeOrganizationId: string | null,
): PlannedAddition[] {
  const out: PlannedAddition[] = [];
  const seen = new Set<string>();
  for (const userId of userIds) {
    if (seen.has(userId)) continue;
    seen.add(userId);
    const own = rowsInUnit(rows, userId, unitId, activeOrganizationId);
    if (own.some((r) => isHolding(r, nowMs))) continue;
    out.push({ userId, replaces: own.find((r) => statusOf(r, nowMs) === 'ended')?.id ?? null });
  }
  return out;
}

/** The payload of one new row. Blank parts are left off, so the server's defaults hold. */
export function newRowPayload(
  position: string,
  userId: string,
  opts: { validUntil: string | null; businessUnitId: string | null; reason: string },
): Record<string, unknown> {
  const body: Record<string, unknown> = { user_id: userId, [MEMBER_POSITION_FIELD]: position };
  if (opts.validUntil) body.valid_until = opts.validUntil;
  if (opts.businessUnitId) body.business_unit_id = opts.businessUnitId;
  const reason = opts.reason.trim();
  if (reason) body.reason = reason;
  return body;
}

// ── Refusals ─────────────────────────────────────────────────────────

/** The ADR-0112 code of a refused call: `code`, then `details.code`. */
export function refusalCode(err: unknown): string | null {
  const e = err as { code?: unknown; details?: { code?: unknown } | null } | null | undefined;
  if (typeof e?.code === 'string' && e.code) return e.code;
  const nested = e?.details?.code;
  return typeof nested === 'string' && nested ? nested : null;
}

function httpStatusOf(err: unknown): number | null {
  const e = err as { httpStatus?: unknown; status?: unknown } | null | undefined;
  const s = e?.httpStatus ?? e?.status;
  return typeof s === 'number' ? s : null;
}

/** The codes that say another writer got there first: a row already written, or already gone. */
const ROW_EXISTS_CODES = new Set(['UNIQUE_VIOLATION', 'DUPLICATE_RECORD']);
const ROW_GONE_CODES = new Set(['RECORD_NOT_FOUND', 'NOT_FOUND']);

/** A create refused because the row exists already (someone added the person meanwhile). */
export function isRowAlreadyThere(err: unknown): boolean {
  const code = refusalCode(err);
  return code !== null && ROW_EXISTS_CODES.has(code);
}

/** A delete refused because the row is gone already (someone removed it meanwhile). */
export function isRowAlreadyGone(err: unknown): boolean {
  const code = refusalCode(err);
  if (code !== null) return ROW_GONE_CODES.has(code);
  return httpStatusOf(err) === 404;
}

// ── Delegated scope ──────────────────────────────────────────────────

/**
 * Does the caller's delegable-scope report put `position` outside what it may
 * assign? `true` only where the report names delegated scopes and its
 * `assignablePositions` does not list the position: the server's
 * delegated-administration gate then refuses every add of it
 * (`DELEGATION_SCOPE_VIOLATION`, ADR-0090 D6/D12). It says nothing about a
 * remove, which `reportedRemoval` reads: the list is empty while no held
 * scope's own business unit is switched on, and the gate still admits a removal
 * there. No report (in flight, not
 * served, or failed), a tenant-level administrator and a caller holding no
 * delegated scope answer `false` — the server decides.
 */
export function outsideDelegatedPositionScope(report: DelegableScope | null | undefined, position: string): boolean {
  if (!report || report.isTenantAdmin || report.scopes.length === 0) return false;
  return !report.assignablePositions.includes(position);
}

/**
 * The departments a delegated administrator may anchor a row at (their
 * subtree, as the delegable-scope report serves it), or `null` where the
 * caller is not one: no report, a tenant-level administrator, or a caller
 * holding no delegated scope. The server's gate refuses a delegate any new or
 * changed row with no anchor or one outside this list (ADR-0090 Addendum). A
 * switched-off one is not on it: the gate admits a removal there, which
 * `reportedRemoval` reads.
 */
export function delegatePlaceableUnits(report: DelegableScope | null | undefined): readonly string[] | null {
  if (!report || report.isTenantAdmin || report.scopes.length === 0) return null;
  return report.placeableBusinessUnitIds;
}

/**
 * May the caller be offered a change that gives on this row (edit, move,
 * re-add)? Any row for a caller who is not a delegate (`placeable` `null`); for a delegate,
 * only a row anchored at one of the departments the report lists. An unanchored
 * row, or one anchored outside the subtree, is an administrator's to change. A
 * row in a switched-off business unit of the subtree is offered no such change;
 * its removal is `reportedRemoval`'s to say, and this is the rule for a removal
 * only on a server that does not report one.
 */
export function rowInDelegateScope(row: { businessUnitId: string | null }, placeable: readonly string[] | null): boolean {
  if (placeable === null) return true;
  return row.businessUnitId !== null && placeable.includes(row.businessUnitId);
}

/**
 * A write the server refused for the caller's authority (`403`, or a code that
 * says so): the page says it in the UI's language rather than pass the
 * server's sentence through.
 */
export function isAuthorityRefusal(err: unknown): boolean {
  const code = refusalCode(err);
  if (code !== null && AUTHORITY_CODES.has(code)) return true;
  return httpStatusOf(err) === 403;
}

const AUTHORITY_CODES = new Set(['PERMISSION_DENIED', 'DELEGATION_SCOPE_VIOLATION', 'FORBIDDEN']);

// ── Editing, moving and re-adding (objectstack#41805) ────────────────

/** One op of a cross-object batch, as `DataSource.batchTransaction` takes it. */
export interface MemberBatchOp {
  object: string;
  action: 'create' | 'update' | 'delete';
  id?: string;
  data?: Record<string, unknown>;
}

/**
 * The part a batch op plays, as a refusal names it: removing the row the
 * person holds now, removing an ended row the new one takes the place of, or
 * writing the new row.
 */
export type MemberBatchStep = 'removal' | 'endedRemoval' | 'assignment';

/** A batch and the step each of its ops is, index-aligned; an op past the steps has no name of its own (`planSettings`). */
export interface MemberBatchPlan {
  operations: MemberBatchOp[];
  steps: MemberBatchStep[];
}

/** The settings an edit, a move or a re-add writes, as the admin chose them. */
export interface MemberSettingsChoice {
  /** The inclusive end day (`YYYY-MM-DD`), or `null` for long-term. */
  endDay: string | null;
  /** `null` follows the person's own department. */
  businessUnitId: string | null;
  reason: string;
}

/**
 * The stored `valid_until` a choice writes for `row`: the row's own stored
 * bound while the chosen end day is the one it is shown as (so a save that
 * did not touch the date never moves the instant), else the chosen day's
 * exclusive bound, `null` for long-term.
 */
export function validUntilOf(row: Pick<MemberRow, 'validUntil'>, endDay: string | null, zone: string): string | null {
  if (endDay === null) return null;
  const stored = row.validUntil;
  if (stored !== null && !Number.isNaN(stored) && endDayOf(stored, zone) === endDay) return new Date(stored).toISOString();
  return validUntilForEndDay(endDay, zone);
}

/**
 * An edit in place: the columns of `row` the choice changes, or `null` when
 * it changes none (nothing is written). One update of the row, so its id and
 * history stay.
 */
export function planEdit(row: MemberRow, choice: MemberSettingsChoice, zone: string): Record<string, unknown> | null {
  const patch: Record<string, unknown> = {};
  const until = validUntilOf(row, choice.endDay, zone);
  const was = row.validUntil === null || Number.isNaN(row.validUntil) ? null : new Date(row.validUntil).toISOString();
  if (until !== was) patch.valid_until = until;
  if ((choice.businessUnitId ?? null) !== row.businessUnitId) patch.business_unit_id = choice.businessUnitId ?? null;
  const reason = choice.reason.trim();
  if (reason !== row.reason) patch.reason = reason === '' ? null : reason;
  return Object.keys(patch).length > 0 ? patch : null;
}

/** The new row a batch writes for `userId` in `position`, with the chosen settings. */
function assignmentOp(position: string, userId: string, row: Pick<MemberRow, 'validUntil'>, choice: MemberSettingsChoice, zone: string): MemberBatchOp {
  return {
    object: MEMBER_OBJECT,
    action: 'create',
    data: newRowPayload(position, userId, {
      validUntil: validUntilOf(row, choice.endDay, zone),
      businessUnitId: choice.businessUnitId,
      reason: choice.reason,
    }),
  };
}

const removalOp = (id: string): MemberBatchOp => ({ object: MEMBER_OBJECT, action: 'delete', id });

/**
 * Re-adding a person whose row of `position` has ended (`replaces`): one
 * batch that removes the ended row and writes the fresh one, so the unique
 * index never answers a duplicate of the ended row and a refusal of either
 * leaves the ended row as it was. `alsoEnded` are the person's ended rows of
 * the chosen department, when that is not the department of `replaces`.
 */
export function planReAdd(
  position: string,
  userId: string,
  replaces: string,
  choice: MemberSettingsChoice,
  zone: string,
  alsoEnded: readonly string[] = [],
): MemberBatchPlan {
  const ended = [replaces, ...alsoEnded];
  return {
    operations: [...ended.map(removalOp), assignmentOp(position, userId, { validUntil: null }, choice, zone)],
    steps: [...ended.map((): MemberBatchStep => 'endedRemoval'), 'assignment'],
  };
}

/** Why settings are not written: a row that still holds (or will hold) the position stands in the chosen department. */
export type SettingsPlanRefusal = 'unchanged' | 'alreadyHolds';

/**
 * What saving the settings of `row` writes, compared by department as an add
 * is (objectstack#44073): the person's other rows of the position in the
 * chosen department stand in the way. One that still holds the position there
 * refuses the save before any write; an ended one is removed in the same
 * request. An ended `row` is added again (`planReAdd`); a current one is one
 * update of the row, alone or in a batch after the removal. That batch names no
 * step for its update: a refusal of it reads as one of the whole request.
 */
export function planSettings(
  row: MemberRow,
  position: string,
  rows: readonly MemberRow[],
  choice: MemberSettingsChoice,
  nowMs: number,
  zone: string,
): { patch: Record<string, unknown> } | { batch: MemberBatchPlan } | SettingsPlanRefusal {
  const reAdd = statusOf(row, nowMs) === 'ended';
  const patch = reAdd ? {} : planEdit(row, choice, zone);
  if (patch === null) return 'unchanged';
  const beside =
    choice.businessUnitId === row.businessUnitId
      ? []
      : rowsInUnit(rows, row.userId, choice.businessUnitId, row.organizationId).filter((r) => r.id !== row.id);
  if (beside.some((r) => isHolding(r, nowMs))) return 'alreadyHolds';
  const ended = beside.map((r) => r.id);
  if (reAdd) return { batch: planReAdd(position, row.userId, row.id, choice, zone, ended) };
  if (ended.length === 0) return { patch };
  return {
    batch: {
      operations: [...ended.map(removalOp), { object: MEMBER_OBJECT, action: 'update', id: row.id, data: patch }],
      steps: ended.map((): MemberBatchStep => 'endedRemoval'),
    },
  };
}

/** A move that cannot be planned, and why. */
export type MovePlanRefusal = 'samePosition' | 'alreadyHolds';

/**
 * Moving the person of `row` to `target`: one batch that removes `row` and
 * writes the person's row of `target` in the chosen department, after removing
 * the person's ended row of `target` there, if they have one, which the unique
 * index would otherwise refuse. `targetRows` are the person's rows of `target`
 * the caller reads; one that still holds (or will hold) the position in that
 * department makes the move nothing to do, and it is refused here, before any
 * write. One in another department stays beside the new row.
 */
export function planMove(
  row: MemberRow,
  currentPosition: string,
  target: string,
  targetRows: readonly MemberRow[],
  choice: MemberSettingsChoice,
  nowMs: number,
  zone: string,
): MemberBatchPlan | MovePlanRefusal {
  if (target === currentPosition) return 'samePosition';
  const own = rowsInUnit(targetRows, row.userId, choice.businessUnitId, row.organizationId);
  if (own.some((r) => isHolding(r, nowMs))) return 'alreadyHolds';
  const ended = own.find((r) => statusOf(r, nowMs) === 'ended');
  const plan: MemberBatchPlan = { operations: [removalOp(row.id)], steps: ['removal'] };
  if (ended) {
    plan.operations.push(removalOp(ended.id));
    plan.steps.push('endedRemoval');
  }
  plan.operations.push(assignmentOp(target, row.userId, row, choice, zone));
  plan.steps.push('assignment');
  return plan;
}

/**
 * The step of `plan` a refused batch names: the server's `failedOperation`
 * index (the refusal body, which the client SDK carries on `details`). `null`
 * when the refusal names no op inside the plan — the request as a whole was
 * refused.
 */
export function failedStepOf(err: unknown, plan: MemberBatchPlan): MemberBatchStep | null {
  const e = err as {
    failedOperation?: { index?: unknown };
    details?: { failedOperation?: { index?: unknown } } | null;
    body?: { failedOperation?: { index?: unknown } } | null;
  } | null;
  const index = e?.details?.failedOperation?.index ?? e?.failedOperation?.index ?? e?.body?.failedOperation?.index;
  return typeof index === 'number' && Number.isInteger(index) && index >= 0 && index < plan.steps.length
    ? plan.steps[index]
    : null;
}

/**
 * May the caller edit a row in place, by their delegable-scope report? The
 * delegated-administration gate admits an update of an assignment row from a
 * tenant-level administrator and from a delegate whose scope manages
 * assignments (judged on the row before and after, inside their subtree); an
 * organization administrator's right is to create and remove rows only, never
 * to edit one in place (ADR-0090 D12 as amended), so a report naming neither
 * offers no edit — a move and a re-add, which create and remove, stay. No
 * report (in flight, not served, or failed): the server decides.
 */
export function editsInPlace(report: DelegableScope | null | undefined): boolean {
  if (!report) return true;
  return report.isTenantAdmin || report.scopes.some((s) => s.manageAssignments);
}
