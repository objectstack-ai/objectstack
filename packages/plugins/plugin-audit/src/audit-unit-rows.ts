// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44245] The audit rows of one unit of work, written together.
 *
 * A document saved with its lines is one unit of work, and every write in it
 * owes a `sys_audit_log` row and, mostly, a `sys_activity` row. Written one at
 * a time they were two more round trips per line, spent while the save held
 * the other writers of a hosted database. Here the rows wait for the end of
 * the unit and go in one insert per table, inside the unit, just before it
 * commits (`openUnitOfWrite`, objectql). What a reader or an auditor finds is
 * what single inserts in the unit left:
 *
 * - **Same rows.** A row is built when its write happens, by the writer that
 *   always built it; only the insert waits. It is written through the api of
 *   the write it records (`platformSystemApi`), so rows of different callers
 *   go in different inserts and `created_by` still names the row's own writer.
 * - **Same time and order.** `created_at` (and the timeline's `timestamp`) is
 *   the time of the write, noted by {@link AuditUnitRows.hold} and set by the
 *   last before-insert hook, for a row that is being written from here only. No
 *   caller can set it: a caller hands the platform a business record, never
 *   one of these rows. No row is dated ahead of the clock: held writes come
 *   faster than one a millisecond, and a row dated on would sort after a later
 *   write of the same record. Writes that share a time keep their order by
 *   their ids, by which the drivers break a tie ({@link newRowId}).
 * - **Same fate.** The rows commit or roll back with the writes they record. A
 *   write in a savepoint is not held, so a part that is undone alone takes its
 *   rows with it. A process that stops before the commit leaves neither the
 *   writes nor their rows. Tables on a datasource of their own are not in the
 *   unit, and their rows are not held ({@link auditUnitOf}).
 * - **Same reads.** An engine read, update or delete of either table inside
 *   the unit writes what is held first ({@link installAuditUnitHooks}). Raw
 *   SQL does not, nor does a query on another object that reaches the tables
 *   through a relation, nor a read made in a savepoint.
 * - **Same loss.** A row the database or a hook refuses is lost alone, with
 *   the activity row due after it, and is reported by the writer's own
 *   reporter: one `error` line per audited object, table, code and set of lost
 *   rows it names. The save goes on, except where the refusal itself ended the
 *   transaction (PostgreSQL), and there the commit is refused as it always was.
 *   Outside a transaction a single write, and each record of an update or a
 *   delete of several, loses less ([#44844]): its two rows are sent together,
 *   so there the activity row of a refused ledger row is stored. Not so for a
 *   row held for an insert of several rows or an import (below): it is lost as
 *   in a unit.
 *
 * [#44313] An insert of several rows outside any unit holds its audit rows the
 * same way, until it returns: `audit-batch-scope.ts`, which also says what
 * differs where nothing can roll back, and who else asks for one.
 */

import { AsyncLocalStorage } from 'node:async_hooks';
import { randomBytes } from 'node:crypto';
import { openUnitOfWrite, type OpenUnit } from '@objectstack/objectql/core';
import { AUDIT_BATCH_SLOT, auditBatchOf, runAsAuditBatch, type AuditBatch } from './audit-batch-scope.js';

/** The two tables, in the order held rows are written: an activity row follows its ledger row. */
export type AuditTrailTable = 'sys_audit_log' | 'sys_activity';
const TABLES: ReadonlySet<string> = new Set<AuditTrailTable>(['sys_audit_log', 'sys_activity']);

type Row = Record<string, any>;

/** One write's rows, and what a report of their loss names. */
export interface AuditTrailEntry {
  /** The audited object and action. */
  object: string;
  action: string;
  auditRow: Row;
  activityRow: Row | undefined;
}

/** Tell the operator that `entry`'s row in `table` was refused with `err`. */
export type ReportLostAuditRow = (
  entry: AuditTrailEntry,
  err: unknown,
  refusal: { table: AuditTrailTable; activityRowLost: boolean },
) => void;

/** The part of the writer's system api the rows are written through. */
interface LedgerApi {
  object(name: string): { create(data: any): Promise<unknown>; find(query: any): Promise<any[]> };
}

/** What one unit holds: the entries of each caller, in the order of the writes. */
interface HeldRows {
  callers: Map<string, { sys: LedgerApi; entries: AuditTrailEntry[] }>;
  count: number;
  /** Their text, in bytes ({@link textBytes}). */
  bytes: number;
  /** The time the last write was dated, in milliseconds. */
  last: number;
  /** How many writes before the last one have its time. */
  turn: number;
  /** The unit already has the write of these rows on its list for the commit. */
  due: boolean;
  /** The writes of rows taken from here that still run: a second one starts inside the first when a hook reads a table. */
  writing: Set<Promise<void>>;
}

/**
 * The most writes whose rows one unit holds. Past it they are written on the
 * way, inside the unit: a unit may hold a whole import, and each entry carries
 * a copy of the record before and after.
 */
export const MAX_HELD_ENTRIES = 500;

/**
 * The most text, in bytes, one unit holds, and so the most one joint insert
 * carries: rows are written before an entry that would pass it is held. MySQL
 * and MariaDB close the connection on a statement above `max_allowed_packet`,
 * which would lose the save itself where single inserts passed. The smallest
 * default among them is 4 MB (MySQL 5.7), and quoting can double a text full
 * of quotes, as a JSON column is; one megabyte stays under it with room to
 * spare. An entry that is larger by itself goes alone, as it always did.
 */
export const MAX_HELD_BYTES = 1024 * 1024;

/** The bytes of the text in `row`, which is all of its size that can grow. */
const textBytes = (row: Row | undefined): number =>
  Object.values(row ?? {}).reduce<number>((sum, value) => sum + (typeof value === 'string' ? Buffer.byteLength(value) : 0), 0);

/**
 * Set while held rows are being written: the time of each, by its id. The
 * engine dates every insert with the time of the insert, so the before-insert
 * hook puts the time of the write back. And a hook that reads a table then
 * must not wait for that very write.
 */
const writingHeldRows = new AsyncLocalStorage<ReadonlyMap<unknown, string>>();

/** After every hook that dates or fills a row (the engine's own runs at 10). */
const DATE_PRIORITY = 10_000;

/** Past it a write is dated one millisecond on: {@link newRowId} has three digits for the turn. */
const MAX_TURN = 999;

/**
 * An id of the form the drivers mint (16 characters of the URL-safe alphabet),
 * which sorts after those of the turns before `turn`. Digits, because every
 * collation orders those the same way. The rest is random, 78 bits of it.
 */
const newRowId = (turn: number): string => String(turn).padStart(3, '0') + randomBytes(10).toString('base64url').slice(0, 13);

/**
 * The unit a write made with `transaction` may leave its audit rows to, or
 * `undefined` when they are written at once. Both tables must be in it: with a
 * `telemetry` datasource they are not, and their rows stay when the unit rolls
 * back, as decided (ADR-0119 D1-R3). Outside a transaction it is the insert of
 * several rows the write belongs to, if there is one.
 */
export function auditUnitOf(engine: unknown, transaction: unknown): OpenUnit | AuditBatch | undefined {
  const unit = openUnitOfWrite(engine, 'sys_audit_log', transaction);
  if (unit && openUnitOfWrite(engine, 'sys_activity', transaction) === unit) return unit;
  return auditBatchOf(engine, transaction);
}

export interface AuditUnitRows {
  /**
   * Hold `entry` for the end of `unit`. `caller` tells callers apart whose
   * rows must not share an insert; `sys` writes the rows of this one.
   */
  hold(unit: OpenUnit | AuditBatch, caller: string, sys: LedgerApi, entry: AuditTrailEntry): Promise<void>;
  /** Write what `unit` holds now. Never throws: a lost row is reported. */
  write(unit: OpenUnit): Promise<void>;
}

export function createAuditUnitRows(report: ReportLostAuditRow): AuditUnitRows {
  // Weak: a unit that rolls back drops its rows by being forgotten.
  const units = new WeakMap<OpenUnit, HeldRows>();

  const write = async (unit: OpenUnit): Promise<void> => {
    const held = units.get(unit);
    if (!held) return;
    // Asked again after each wait: another waiter may have taken what is held by then.
    while (held.writing.size > 0 && !writingHeldRows.getStore()) await Promise.all(held.writing);
    if (held.count === 0) return;
    const callers = [...held.callers.values()];
    held.callers.clear();
    held.count = 0;
    held.bytes = 0;
    const times = new Map<unknown, string>();
    for (const { entries } of callers) {
      for (const { auditRow, activityRow } of entries) {
        times.set(auditRow.id, auditRow.created_at);
        if (activityRow) times.set(activityRow.id, activityRow.created_at);
      }
    }
    const writing = writingHeldRows.run(times, async () => {
      for (const { sys, entries } of callers) await writeEntries(sys, entries, report);
    });
    const running: Set<Promise<void>> = held.writing;
    running.add(writing);
    try {
      await writing;
    } finally {
      running.delete(writing);
    }
  };

  const hold: AuditUnitRows['hold'] = async (unit, caller, sys, entry) => {
    let held = units.get(unit);
    if (!held) units.set(unit, (held = { callers: new Map(), count: 0, bytes: 0, last: 0, turn: 0, due: false, writing: new Set() }));
    const now = Math.max(Date.now(), held.last);
    held.turn = now > held.last ? 0 : held.turn + 1;
    held.last = now;
    if (held.turn > MAX_TURN) {
      held.last += 1;
      held.turn = 0;
    }
    const at = new Date(held.last).toISOString();
    Object.assign(entry.auditRow, { id: newRowId(held.turn), created_at: at });
    if (entry.activityRow) Object.assign(entry.activityRow, { id: newRowId(held.turn), created_at: at, timestamp: at });
    const bytes = textBytes(entry.auditRow) + textBytes(entry.activityRow);
    const most = 'maxEntries' in unit ? unit.maxEntries : MAX_HELD_ENTRIES;
    while (held.count > 0 && (held.count >= most || held.bytes + bytes > MAX_HELD_BYTES)) await write(unit);
    const same = held.callers.get(caller);
    if (same) same.entries.push(entry);
    else held.callers.set(caller, { sys, entries: [entry] });
    held.count += 1;
    held.bytes += bytes;
    if (!held.due) {
      const mine = held;
      mine.due = true;
      unit.beforeCommit(async () => {
        mine.due = false;
        await write(unit);
      });
    }
  };

  return { hold, write };
}

/** Write one caller's entries: every ledger row, then the activity row of each entry whose ledger row landed. */
async function writeEntries(sys: LedgerApi, entries: AuditTrailEntry[], report: ReportLostAuditRow): Promise<void> {
  const unrecorded = await insertTogether(sys, 'sys_audit_log', entries.map((entry) => entry.auditRow));
  for (const [i, err] of unrecorded) {
    report(entries[i]!, err, { table: 'sys_audit_log', activityRowLost: entries[i]!.activityRow !== undefined });
  }
  const mirrored = entries.filter((entry, i) => entry.activityRow !== undefined && !unrecorded.has(i));
  const unmirrored = await insertTogether(sys, 'sys_activity', mirrored.map((entry) => entry.activityRow!));
  for (const [i, err] of unmirrored) report(mirrored[i]!, err, { table: 'sys_activity', activityRowLost: false });
}

/**
 * Insert `rows` in one statement, and answer the ones that are lost, by index.
 * A refused joint insert says nothing about which row was refused, so the rows
 * are then written one by one and only a refused one is lost. A driver without
 * transactions may have stored some of them: the rows carry their ids, and one
 * that is found is not written again. When not even that question is answered,
 * the transaction is over (PostgreSQL) or the table is out of reach: every row
 * is lost to the joint insert's own error, not to the errors that follow it.
 */
async function insertTogether(sys: LedgerApi, table: AuditTrailTable, rows: Row[]): Promise<Map<number, unknown>> {
  const lost = new Map<number, unknown>();
  if (rows.length === 0) return lost;
  const repository = sys.object(table);
  if (rows.length === 1) {
    await repository.create(rows[0]).catch((err: unknown) => lost.set(0, err));
    return lost;
  }
  try {
    await repository.create(rows.map((row) => ({ ...row })));
    return lost;
  } catch (refused) {
    let stored: Set<unknown>;
    try {
      const found = await repository.find({ where: { id: { $in: rows.map((row) => row.id) } }, fields: ['id'], limit: rows.length });
      stored = new Set(found.map((row) => row.id));
    } catch {
      rows.forEach((_row, i) => lost.set(i, refused));
      return lost;
    }
    for (const [i, row] of rows.entries()) {
      if (!stored.has(row.id)) await repository.create(row).catch((err: unknown) => lost.set(i, err));
    }
    return lost;
  }
}

/**
 * Install what the engine owes held rows: the time of the write on each one as
 * it is stored, an engine read, update or delete of either table writing the
 * rows its unit holds first, and an insert of several rows running as a holder
 * of its own ({@link runAsAuditBatch}), which the engine's {@link AUDIT_BATCH_SLOT}
 * offers to other packages. The read and the insert are a middleware rather than a
 * hook: `count` and `aggregate` fire none. Registered for every object and not for the two, because
 * `hasObjectMiddleware` would make the analytics read of them give up its
 * native query for a gate that is none.
 */
export function installAuditUnitHooks(engine: any, packageId: string, rows: AuditUnitRows): void {
  const dateHeldRow = (ctx: any): void => {
    const times = writingHeldRows.getStore();
    const at = times?.get(ctx?.input?.data?.id);
    if (at !== undefined) ctx.input.data.created_at = at;
  };
  for (const object of TABLES) engine.registerHook('beforeInsert', dateHeldRow, { object, packageId, priority: DATE_PRIORITY });
  engine[AUDIT_BATCH_SLOT] = (writes: () => Promise<void>): Promise<void> => runAsAuditBatch(engine, undefined, writes);
  if (typeof engine?.registerMiddleware !== 'function') return;
  engine.registerMiddleware(async (ctx: any, next: () => Promise<void>) => {
    if (TABLES.has(ctx?.object) && ctx.operation !== 'insert') {
      const unit = auditUnitOf(engine, ctx.context?.transaction);
      if (unit) await rows.write(unit);
    }
    if (ctx?.operation === 'insert' && Array.isArray(ctx.data) && ctx.data.length > 1 && !TABLES.has(ctx.object)) {
      return runAsAuditBatch(engine, ctx.context?.transaction, next);
    }
    await next();
  });
}
