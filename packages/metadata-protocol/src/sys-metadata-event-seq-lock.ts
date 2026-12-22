// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The store's lock on the metadata EVENT LOG: inside one open transaction,
 * the writers that number a `sys_metadata_history` row take turns, from the
 * moment one of them reads the newest `event_seq` until its transaction ends.
 *
 * ## Why the store needs it
 *
 * `SysMetadataRepository` numbers the event log `MAX(event_seq) + 1` (the
 * repository contract's invariants 2 and 5: one strictly increasing,
 * gap-free `seq` for the whole log; invariant 6 replays a resumed watch from
 * it). Two transactions that read the newest number before either commits
 * derive the same next one, and the unique `(event_seq)` index refuses the
 * second history row. The refused save's transaction rolls back whole, so a
 * save of a DIFFERENT item answers `409` and nothing of it is stored.
 * Measured over HTTP on PostgreSQL 16 and MySQL 8.0 at two and at eight
 * concurrent saves of different items: one save in every pair refused, and
 * on MySQL a few `ER_LOCK_WAIT_TIMEOUT` 500s besides. A transaction does not
 * prevent it: it only decides what the loser leaves behind.
 *
 * Retrying the refused history row cannot be done where the number is taken:
 * PostgreSQL aborts the whole transaction on the refusal, and the put usually
 * runs inside a transaction a caller opened (the door's create-only check, a
 * package publish), so only that caller could run it again. So the number is
 * taken under a lock instead, and two writers cannot read the same newest
 * number at all.
 *
 * ## What it is, per dialect
 *
 * - **PostgreSQL**: a transaction-scoped advisory lock
 *   (`pg_advisory_xact_lock`) on one fixed key for the log, taken on the
 *   transaction's own connection, then `MAX(event_seq)` read raw. The lock
 *   ends with the transaction, so the next writer's read (a new statement
 *   under READ COMMITTED, PostgreSQL's default) sees the row this one
 *   committed.
 * - **MySQL**: no transaction-scoped named lock exists (`GET_LOCK` is
 *   session-scoped and would outlive the transaction on a pooled
 *   connection), so the lock is a row lock: `FOR UPDATE` on the log's FIRST
 *   numbered row, which every writer asks for and none ever inserts beside.
 *   The newest number is then read with `FOR UPDATE` too, because a plain
 *   read under REPEATABLE READ answers the transaction's snapshot, which
 *   predates the commit it waited for. ⛔ Not the newest row as the lock: a
 *   locking read at the top of the index takes a gap lock there, gap locks do
 *   not conflict with each other, and two writers then deadlock on their
 *   inserts into that gap.
 * - **Everything else** (SQLite, which serializes writers in the database
 *   file; the in-memory engines; a driver with no raw seam) and **no
 *   transaction** (remote Turso, whose race `appendHistoryRow` answers):
 *   nothing runs, and `undefined` sends the caller to its own read.
 *
 * Both locks end with the transaction: nothing is released by hand, and a
 * crashed writer holds nothing. Seq order is then commit order too, so a
 * watch resumed from a seq never misses a lower one committed later.
 *
 * ## Where it does not reach, said out loud
 *
 * - A MySQL log with no numbered row yet has nothing to lock (locking the
 *   empty index is the gap lock above), so the first saves of a fresh
 *   database can derive the same number. MySQL refuses only the loser's
 *   statement, not its transaction, so the history append numbers the row
 *   past the taken one and inserts it again
 *   ({@link refusedStatementLeavesTransactionOpen}).
 * - A PostgreSQL session set to REPEATABLE READ or SERIALIZABLE reads its
 *   snapshot after the lock, as MySQL would without the locking read.
 * - The lock is held to commit, so a transaction that numbers a row and then
 *   waits on a row another writer holds while that writer waits on this lock
 *   deadlocks; the database detects it and rolls one back. Every put takes the
 *   lock after its name lock (`sys-metadata-name-lock.ts`), and a package
 *   publish takes all its name locks first, so the two never cross there.
 */

import { createHash } from 'node:crypto';
import { dialectOfDriver } from '@objectstack/metadata-core';
import { legacyOrganizationRowsRead } from './protocol-legacy-organization-rows.js';

/** The PostgreSQL statement, with its one binding: the log's key as a signed 64-bit integer. */
export const EVENT_LOG_ADVISORY_LOCK_SQL = 'select pg_advisory_xact_lock(?::bigint)';

/**
 * The advisory-lock key of a history table's event log: the first 8 bytes of
 * SHA-256 of a namespaced spelling, as the signed 64-bit integer
 * `pg_advisory_xact_lock(bigint)` takes. Its own namespace, so it never
 * equals a name lock's key (`metadataNameLockKey`).
 */
export function eventLogLockKey(table: string): string {
    const spelling = `objectstack:event_seq:${JSON.stringify([table])}`;
    return BigInt.asIntN(64, BigInt(`0x${createHash('sha256').update(spelling).digest('hex').slice(0, 16)}`)).toString();
}

/** The statements of each dialect, for a table name this module never takes from a caller's input. */
export function eventLogLockStatements(table: string): { postgresMax: string; mysqlFirstRow: string; mysqlLockFirstRow: string; mysqlMax: string } {
    return {
        postgresMax: `select max("event_seq") as seq from "${table}"`,
        mysqlFirstRow: `select \`event_seq\` as seq from \`${table}\` where \`event_seq\` is not null order by \`event_seq\` asc limit 1`,
        mysqlLockFirstRow:
            `select \`event_seq\` as seq from \`${table}\` where \`event_seq\` is not null order by \`event_seq\` asc limit 1 for update`,
        mysqlMax: `select \`event_seq\` as seq from \`${table}\` where \`event_seq\` is not null order by \`event_seq\` desc limit 1 for update`,
    };
}

/** The tables this lock may name; the name is interpolated into the statements. */
const EVENT_LOG_TABLES: ReadonlySet<string> = new Set(['sys_metadata_history']);

/** The rows of a raw SELECT: a bare array (SQLite), `{ rows }` (pg) or `[rows, fields]` (mysql2). */
function rowsOf(result: unknown): Array<Record<string, unknown>> {
    if (Array.isArray(result)) {
        return (result.length > 0 && Array.isArray(result[0]) ? result[0] : result) as Array<Record<string, unknown>>;
    }
    const rows = (result as { rows?: unknown } | null | undefined)?.rows;
    if (Array.isArray(rows)) return rows as Array<Record<string, unknown>>;
    throw new Error('the raw-SQL seam returned no result set for the event log read');
}

/** The `seq` column of the first row, as a number; `null` for no row or a NULL. Numerics arrive as strings. */
function seqOf(result: unknown): number | null {
    const value = rowsOf(result)[0]?.seq;
    if (value === undefined || value === null) return null;
    const n = typeof value === 'number' ? value : Number(value);
    if (!Number.isFinite(n)) throw new Error(`the event log answered a newest event_seq that is not a number: ${String(value)}`);
    return n;
}

/**
 * Take the event log's lock inside the open transaction (the one `context`
 * threads, else the engine's ambient one) and answer the newest `event_seq`
 * committed before it: `0` for a log with none. `undefined` when this store
 * takes no lock here (see "What it is, per dialect"): the caller reads the
 * newest number its own way. A failing statement throws: a write that could
 * not take its turn does not number a row.
 */
export async function lockEventLogAndReadNewestSeq(
    engine: unknown,
    table: string,
    context?: unknown,
): Promise<number | undefined> {
    if (!EVENT_LOG_TABLES.has(table)) throw new Error(`lockEventLogAndReadNewestSeq: '${table}' is not an event log table`);
    const { driver, options } = legacyOrganizationRowsRead(engine, table, context);
    if (options.transaction === undefined) return undefined;
    const execute = (driver as { execute?: (sql: string, params?: unknown[], opts?: unknown) => Promise<unknown> } | undefined)?.execute;
    if (typeof execute !== 'function') return undefined;
    const run = (sql: string, params: unknown[] = []) => execute.call(driver, sql, params, { transaction: options.transaction });
    const sql = eventLogLockStatements(table);
    const dialect = dialectOfDriver(driver as Parameters<typeof dialectOfDriver>[0]);
    if (dialect === 'postgres') {
        await run(EVENT_LOG_ADVISORY_LOCK_SQL, [eventLogLockKey(table)]);
        return seqOf(await run(sql.postgresMax)) ?? 0;
    }
    if (dialect === 'mysql') {
        // A plain read first: a log with no numbered row has no row to lock,
        // and a locking read of the empty index would take the gap lock this
        // module's header rules out.
        if (seqOf(await run(sql.mysqlFirstRow)) === null) return undefined;
        await run(sql.mysqlLockFirstRow);
        return seqOf(await run(sql.mysqlMax)) ?? 0;
    }
    return undefined;
}

/**
 * Does a refused statement inside this transaction leave the transaction
 * open, to be written in again? MySQL (InnoDB) rolls back the refused
 * statement only; PostgreSQL aborts the whole transaction. Answers `true` for
 * MySQL inside an open transaction, `false` everywhere else.
 *
 * The one caller is the history append on MySQL's empty-log path above
 * ("Where it does not reach"): two first writers of a log with no numbered
 * row take no lock and can derive the same number, and the loser numbers its
 * row past the taken one, in its own transaction. ⛔ Never re-read under the
 * lock there: the refusal left the loser holding a shared lock on the row it
 * collided with, which is the row the lock asks for exclusively, and two
 * losers would wait on each other.
 */
export function refusedStatementLeavesTransactionOpen(engine: unknown, table: string, context?: unknown): boolean {
    const { driver, options } = legacyOrganizationRowsRead(engine, table, context);
    if (options.transaction === undefined) return false;
    return dialectOfDriver(driver as Parameters<typeof dialectOfDriver>[0]) === 'mysql';
}

/**
 * Is `error` the engine's refusal of a history row on the `event_seq` key,
 * and on no other? The engine's `DUPLICATE_RECORD` envelope names the field
 * where the dialect's text names a column (PostgreSQL, SQLite); MySQL's names
 * only the index, `'<table>.<index>'`, so there the driver's own text, kept
 * as the envelope's `cause`, is read for the one index on `event_seq`. A
 * refusal on the lineage key `(type, name, version)` is not this, and neither
 * is a refusal whose key cannot be read.
 */
export function isEventSeqRefusal(error: unknown, table: string): boolean {
    const refused = error as { code?: unknown; object?: unknown; field?: unknown; cause?: unknown } | null | undefined;
    if (refused?.code !== 'DUPLICATE_RECORD' || refused.object !== table) return false;
    if (refused.field !== undefined) return refused.field === 'event_seq';
    const key = new RegExp(`'(?:[A-Za-z0-9_$]+\\.)?[A-Za-z0-9_$]*${table}_event_seq'`);
    let cause: unknown = refused.cause;
    for (let depth = 0; depth < 4 && cause !== null && typeof cause === 'object'; depth++) {
        const c = cause as { message?: unknown; sqlMessage?: unknown; cause?: unknown };
        if ([c.message, c.sqlMessage].some((text) => typeof text === 'string' && key.test(text))) return true;
        cause = c.cause;
    }
    return false;
}
