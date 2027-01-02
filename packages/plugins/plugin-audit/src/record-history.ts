// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#48394] One record's history, read from the compliance ledger for a caller
 * who may read that record: the read behind `GET /data/:object/:id/history`.
 *
 * The caller holds no right to `sys_audit_log` and gains none. This module
 * reads the ledger as the system, and everything that decides WHICH rows is
 * the server's: the object and the record of the path, the record's own
 * organization, the closed list of actions, and where the history starts. The
 * request supplies a page size and a cursor, nothing else.
 *
 * ## Who is answered
 *
 *  1. The record, read as the caller: no row, no history.
 *  2. The caller may read the activity stream (`sys_activity`), the member's
 *     view of the same changes. Whoever is not served that stream is not
 *     served its older part.
 *
 * ## Which fields
 *
 * Judged now, never as of the change, field by field:
 *
 *  - the field is served to this caller unmasked (`resolveServedFields`, the
 *    answer the activity stream narrows by), else it is left out;
 *  - a column the platform maintains is left out, but for the company of a
 *    moved record (`omitPlatformMaintainedColumns`, the activity stream's list);
 *  - a key that names no field of the object today is left out;
 *  - its values show when `resolveFieldHistory` says so for the field as it is
 *    declared now, else the field is named without them.
 *
 * An update left with no field is no entry. The stream decides the second and
 * fourth points when it writes; the ledger keeps every value, so they are
 * decided here on every read.
 *
 * ## Where the history starts
 *
 * At the record's own creation. Reading from newest to oldest, in the order
 * "time, then row id", the history ends with the first `create` row, or before
 * a `purge` row, or before a `delete` row no later `restore` row follows. A
 * restored record is the same record. Where no create row of this record is
 * found, no row older than the record's own creation time belongs to it; an
 * object that keeps no creation time then has no history to answer. A change
 * stored in the very millisecond of the create row is the record's too, unless
 * another record of the id ends or begins in that millisecond. The start
 * is found by its own read on every request, so a cursor cannot move it.
 *
 * ## Organization
 *
 * The record's own (`createRecordOrganizationResolver`, the resolver the
 * writer stamps `tenant_id` with). Where the record has none, its rows carry
 * the organization of whoever made the change: then the caller's own and the
 * unstamped ones are answered, as on the activity stream.
 *
 * ## Paging
 *
 * `nextCursor` names an entry already answered, and is given only when a
 * further entry was found, so neither tells of a change that was left out. The
 * one exception is the bound: one request reads at most
 * {@link RECORD_HISTORY_SCAN_LIMIT} rows, and a request that stops there
 * answers what it found, which may be fewer than asked, with a cursor at the
 * last row it read.
 */

import type { ExecutionContext } from '@objectstack/spec/kernel';
import type { ISecurityService } from '@objectstack/spec/contracts';
import type {
  RecordHistoryAction,
  RecordHistoryActor,
  RecordHistoryChange,
  RecordHistoryEntry,
  RecordHistoryResponse,
} from '@objectstack/spec/api';
import { resolveFieldHistory } from '@objectstack/spec/data';
import { hasPlatformObjectPrefix, isPlatformProvidedObjectName } from '@objectstack/spec/system';
import { createRecordOrganizationResolver } from '@objectstack/metadata-core';
import { omitPlatformMaintainedColumns } from './activity-field-redaction.js';
import { decodeThreadsCursor, encodeThreadsCursor, instantMs } from './comment-threads-query.js';
import { IMPERSONATED_BY_KEY } from './impersonation-attribution.js';
import { isRecord, resolveServedFields, type FieldRedactionLogger } from './served-fields.js';
import { omitSideCopyFromCopy } from './side-copy-columns.js';

const LEDGER = 'sys_audit_log';
const ACTIVITY = 'sys_activity';
const SEAM = 'record history';
const SYSTEM = { isSystem: true } as unknown as ExecutionContext;

/** The most ledger rows one request reads for its page. */
export const RECORD_HISTORY_SCAN_LIMIT = 1_000;
const CHUNK = 200;

/**
 * How far before the record's stamped creation time its own create row may be
 * dated: the two are stamped by different clocks (the application's and the
 * ledger column's default).
 */
const CREATE_ROW_SKEW_MS = 60_000;

const ENTRY_ACTIONS: readonly RecordHistoryAction[] = ['create', 'update', 'delete', 'restore'];
/** The actions the start of a history is judged by. */
const LIFE_ACTIONS = ['create', 'delete', 'restore', 'purge'] as const;

type Row = Record<string, unknown>;

/** The engine slice this read asks. */
export interface RecordHistoryEngine {
  find(object: string, query?: Record<string, unknown>): Promise<unknown>;
  getSchema?(object: string): unknown;
}

export interface RecordHistoryRequest {
  object: string;
  id: string;
  limit: number;
  cursor?: string;
  context: ExecutionContext | undefined;
}

/** The read's closed answer: the door turns each kind into its own response. */
export type RecordHistoryAnswer =
  | { readonly kind: 'history'; readonly history: RecordHistoryResponse }
  | { readonly kind: 'not_offered' }
  | { readonly kind: 'no_record' }
  | { readonly kind: 'forbidden' }
  | { readonly kind: 'invalid_cursor' };

/** What this module adds to the `audit` slot. */
export interface RecordHistoryReader {
  readRecordHistory(request: RecordHistoryRequest): Promise<RecordHistoryAnswer>;
}

type HistorySecurity = Partial<Pick<ISecurityService, 'getReadableFields' | 'getQueryableFields' | 'canReadObject'>>;

export interface RecordHistoryReaderOptions {
  /** Resolved on every read, as the plugin's other ledger members are. */
  getEngine(): unknown;
  getSecurity(): HistorySecurity | undefined;
  logger?: FieldRedactionLogger;
}

/** A row's place in the order the history is told in: its millisecond, then its id. */
interface Position {
  ms: number;
  id: string;
}

const positionOf = (row: Row): Position | null => {
  const ms = instantMs(row.created_at);
  const id = row.id === undefined || row.id === null ? '' : String(row.id);
  return ms === null || id === '' ? null : { ms, id };
};
/** Negative when `a` is newer. */
const newestFirst = (a: Position, b: Position): number => b.ms - a.ms || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0);
const isoOf = (ms: number): string => new Date(ms).toISOString();
const rowsOf = (found: unknown): Row[] => (Array.isArray(found) ? found.filter(isRecord) : []);

interface PlacedRow {
  row: Row;
  at: Position;
}

/**
 * The rows `where` selects, newest first in the total order, in chunks: each
 * yields whole milliseconds, so the order holds whatever precision the column
 * keeps and whichever way the database collates ids.
 */
async function* newestRows(engine: RecordHistoryEngine, where: Row, fields: string[]): AsyncGenerator<PlacedRow[]> {
  let before: number | null = null;
  let size = CHUNK;
  for (;;) {
    const bounded: Row = before === null ? where : { $and: [where, { created_at: { $lt: isoOf(before) } }] };
    const found = rowsOf(await engine.find(LEDGER, {
      where: bounded,
      fields,
      orderBy: [{ field: 'created_at', order: 'desc' }, { field: 'id', order: 'desc' }],
      limit: size,
      context: SYSTEM,
    }));
    const placed: PlacedRow[] = [];
    for (const row of found) {
      const at = positionOf(row);
      if (at) placed.push({ row, at });
    }
    const last = placed[placed.length - 1];
    const more = found.length >= size;
    // The last millisecond of a full chunk may go on past it.
    const whole = more && last ? placed.filter((p) => p.at.ms > last.at.ms) : placed;
    if (more && last && whole.length === 0) {
      size *= 2;
      continue;
    }
    whole.sort((a, b) => newestFirst(a.at, b.at));
    if (whole.length > 0) yield whole;
    if (!more || !last) return;
    before = last.at.ms + 1;
    size = CHUNK;
  }
}

/** Where a history starts: the oldest place it may hold, and whether the record's create row is there. */
interface HistoryStart {
  belongs(at: Position): boolean;
  fromMs: number | null;
  atCreation: boolean;
}

/** The start of the record's history, or `null` when nothing says where it is. Exported for direct testing. */
export async function findHistoryStart(
  engine: RecordHistoryEngine,
  rowsOfRecord: Row,
  recordCreatedAt: unknown,
): Promise<HistoryStart | null> {
  const createdMs = instantMs(recordCreatedAt);
  let edge: { at: Position; inclusive: boolean; wholeMs?: boolean } | null = null;
  let restored = false;
  walk: for await (const chunk of newestRows(
    engine,
    { $and: [rowsOfRecord, { action: { $in: [...LIFE_ACTIONS] } }] },
    ['id', 'created_at', 'action'],
  )) {
    for (const { row, at } of chunk) {
      if (row.action === 'restore') restored = true;
      else if (row.action === 'delete' && restored) restored = false;
      else {
        edge = {
          at,
          inclusive: row.action === 'create',
          // A change stored in the millisecond of the create sorts on either
          // side of it by id alone. It is this record's unless an earlier
          // record of the id also ends, or begins, in that millisecond.
          wholeMs: !chunk.some((other) => other.at.ms === at.ms && newestFirst(other.at, at) > 0 && other.row.action !== 'restore'),
        };
        break walk;
      }
    }
  }
  if (edge?.inclusive && (createdMs === null || edge.at.ms >= createdMs - CREATE_ROW_SKEW_MS)) {
    const { at: start, wholeMs } = edge;
    return { belongs: (at) => (wholeMs ? at.ms >= start.ms : newestFirst(at, start) <= 0), fromMs: start.ms, atCreation: true };
  }
  // No create row of this record: its own creation time bounds it, and a
  // record that has none has nothing to tell its rows from an earlier one's.
  if (createdMs === null) return null;
  const end = edge?.at ?? null;
  return {
    belongs: (at) => at.ms >= createdMs && (end === null || newestFirst(at, end) < 0),
    fromMs: createdMs,
    atCreation: false,
  };
}

/** One side of a stored change, as an object; `{}` for anything else. */
function sideOf(raw: unknown): Row {
  let value = raw;
  if (typeof raw === 'string') {
    try {
      value = JSON.parse(raw);
    } catch {
      return {};
    }
  }
  return isRecord(value) ? { ...value } : {};
}

/**
 * The changes of one update row this reader is answered. `served` is the
 * reader's field answer, `null` when nothing narrows it. Exported for direct
 * testing.
 */
export function servedChangesOf(
  row: Row,
  objectDef: { name?: unknown; fields?: unknown } & Row,
  served: ReadonlySet<string> | null,
): RecordHistoryChange[] {
  const fields = isRecord(objectDef.fields) ? objectDef.fields : {};
  const sides = [row.old_value, row.new_value].map((raw) => {
    const side = sideOf(raw);
    omitSideCopyFromCopy(objectDef.name, side);
    return omitPlatformMaintainedColumns(side, fields, true) ?? {};
  });
  const [before, after] = sides as [Row, Row];
  const out: RecordHistoryChange[] = [];
  for (const field of new Set([...Object.keys(before), ...Object.keys(after)])) {
    const def = Object.prototype.hasOwnProperty.call(fields, field) ? fields[field] : undefined;
    if (!isRecord(def) || (served !== null && !served.has(field))) continue;
    out.push(
      resolveFieldHistory(def, objectDef as never)
        ? { field, from: before[field] ?? null, to: after[field] ?? null }
        : { field },
    );
  }
  return out;
}

const text = (value: unknown): string | undefined =>
  typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;

/** Who a row says made the change. Named marks only: the rest of `metadata` is never answered. */
function actorOf(row: Row): RecordHistoryActor {
  const marks = sideOf(row.metadata);
  const impersonatedBy = text(marks[IMPERSONATED_BY_KEY]);
  const performedBy = text(marks.performed_by);
  const performedByClientName = text(marks.performed_by_client_name);
  const agentRunId = text(marks.agent_run_id);
  return {
    id: text(row.user_id) ?? null,
    ...(impersonatedBy ? { impersonatedBy } : {}),
    ...(performedBy ? { performedBy } : {}),
    ...(performedByClientName ? { performedByClientName } : {}),
    ...(agentRunId ? { agentRunId } : {}),
  };
}

/** Name each entry's user, read as the caller; a name that cannot be read is left out. */
async function nameActors(
  engine: RecordHistoryEngine,
  entries: RecordHistoryEntry[],
  context: ExecutionContext | undefined,
): Promise<void> {
  const ids = [...new Set(entries.map((e) => e.actor.id).filter((id): id is string => id !== null))];
  if (ids.length === 0) return;
  const names = new Map<string, string>();
  try {
    const users = await engine.find('sys_user', { where: { id: { $in: ids } }, fields: ['id', 'name'], limit: ids.length, context });
    for (const user of rowsOf(users)) {
      const name = text(user.name);
      if (name) names.set(String(user.id), name);
    }
  } catch {
    return; // The caller reads no user: the ids stand alone.
  }
  for (const entry of entries) {
    const name = entry.actor.id === null ? undefined : names.get(entry.actor.id);
    if (name) entry.actor.name = name;
  }
}

/** Whether `object` offers the history read: an app's object that turns it on. */
function offersHistory(object: string, def: Row | null): def is Row {
  if (isPlatformProvidedObjectName(object) || hasPlatformObjectPrefix(object)) return false;
  return isRecord(def?.enable) && def.enable.trackHistory === true;
}

/** Build the `audit` slot's history read. */
export function createRecordHistoryReader(opts: RecordHistoryReaderOptions): RecordHistoryReader {
  return {
    async readRecordHistory({ object, id, limit, cursor, context }) {
      const engine = opts.getEngine() as RecordHistoryEngine | undefined;
      if (!engine || typeof engine.find !== 'function') throw new Error('[audit] record history: no data engine is available');
      const schema = engine.getSchema?.(object);
      const def = isRecord(schema) ? schema : null;
      if (!offersHistory(object, def)) return { kind: 'not_offered' };

      // 1. The record, as the caller.
      const [own] = rowsOf(await engine.find(object, { where: { id }, fields: ['id'], limit: 1, context }));
      if (!own || String(own.id) !== id) return { kind: 'no_record' };
      // 2. The activity stream's own object grant.
      const security = opts.getSecurity();
      const isSystem = (context as { isSystem?: unknown } | undefined)?.isSystem === true;
      if (!isSystem && security && typeof security.canReadObject === 'function') {
        let admitted = false;
        try {
          admitted = (await security.canReadObject(ACTIVITY, { ...(context ?? {}) } as never)) === true;
        } catch (err) {
          opts.logger?.warn(`[audit] ${SEAM}: the read admission for '${ACTIVITY}' failed, refusing (${(err as Error)?.message ?? err})`);
        }
        if (!admitted) return { kind: 'forbidden' };
      }

      let after: Position | null = null;
      if (cursor !== undefined) {
        const decoded = decodeThreadsCursor(cursor);
        if (!decoded) return { kind: 'invalid_cursor' };
        after = { ms: instantMs(decoded.createdAt) as number, id: decoded.id };
      }

      // The record's own facts: its organization and its creation time. Read by
      // the server, answered to nobody.
      const [stored] = rowsOf(await engine.find(object, { where: { id }, limit: 1, context: SYSTEM }));
      if (!stored) return { kind: 'no_record' };
      const organization = createRecordOrganizationResolver(engine).organizationOf(object, stored);
      const ofRecord: Row = { object_name: object, record_id: id, ...(organization ? { tenant_id: organization } : {}) };
      const start = await findHistoryStart(engine, ofRecord, stored.created_at);
      if (!start) return { kind: 'history', history: { entries: [], nextCursor: null, complete: false } };

      const answer = isSystem
        ? ({ kind: 'unnarrowed' } as const)
        : await resolveServedFields(security, object, context, opts.logger, SEAM);
      const served = answer.kind === 'unnarrowed' ? null : new Set(answer.kind === 'narrowed' ? answer.fields.map(String) : []);

      const bounds: Row[] = [ofRecord, { action: { $in: [...ENTRY_ACTIONS] } }];
      if (start.fromMs !== null) bounds.push({ created_at: { $gte: isoOf(start.fromMs) } });
      if (after) bounds.push({ created_at: { $lt: isoOf(after.ms + 1) } });
      if (!organization) {
        const callerOrganization = text((context as { tenantId?: unknown } | undefined)?.tenantId);
        bounds.push(callerOrganization
          ? { $or: [{ tenant_id: callerOrganization }, { tenant_id: { $null: true } }] }
          : { tenant_id: { $null: true } });
      }

      const entries: RecordHistoryEntry[] = [];
      let next: Position | null = null;
      let lastEntry: Position | null = null;
      let lastRead: Position | null = null;
      let scanned = 0;
      page: for await (const chunk of newestRows(
        engine,
        { $and: bounds },
        ['id', 'created_at', 'action', 'user_id', 'old_value', 'new_value', 'metadata'],
      )) {
        for (const { row, at } of chunk) {
          if (after && newestFirst(at, after) <= 0) continue;
          if (!start.belongs(at)) continue;
          if (scanned >= RECORD_HISTORY_SCAN_LIMIT) {
            next = lastRead;
            break page;
          }
          scanned++;
          lastRead = at;
          const action = row.action as RecordHistoryAction;
          const changes = action === 'update' ? servedChangesOf(row, def, served) : [];
          if (action !== 'update' || changes.length > 0) {
            if (entries.length >= limit) {
              // A further entry exists: the page after this one starts past the last one answered.
              next = lastEntry;
              break page;
            }
            entries.push({ id: at.id, at: isoOf(at.ms), action, actor: actorOf(row), changes });
            lastEntry = at;
          }
        }
      }
      await nameActors(engine, entries, context);
      const nextCursor = next ? encodeThreadsCursor({ createdAt: isoOf(next.ms), id: next.id }) : null;
      return {
        kind: 'history',
        history: { entries, nextCursor, ...(nextCursor === null ? { complete: start.atCreation } : {}) },
      };
    },
  };
}
