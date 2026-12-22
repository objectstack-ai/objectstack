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
 * - A MySQL log with no numbered row yet has no first row to lock, and
 *   locking the empty index is the gap lock above. Its first writers take
 *   turns under a session lock instead (`GET_LOCK`, named for the database
 *   and the table), from before their locking read of the newest number to
 *   the end of the repository's transaction callback, where
 *   {@link releaseEventLogBootstrapLock} lets it go on the same connection.
 *   Held that short, it cannot outlive the transaction on a pooled
 *   connection. Under it the writer still asks for the first-row lock: the
 *   next one's locking read finds the row this one inserted and waits on it
 *   until it commits, so from the first numbered row on every writer queues
 *   on that row. Once one has committed, the session lock is never asked for
 *   again.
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
export function eventLogLockStatements(table: string): {
    postgresMax: string;
    mysqlFirstRow: string;
    mysqlLockFirstRow: string;
    mysqlMax: string;
    mysqlBootstrapLock: string;
    mysqlBootstrapRelease: string;
} {
    return {
        postgresMax: `select max("event_seq") as seq from "${table}"`,
        mysqlFirstRow: `select \`event_seq\` as seq from \`${table}\` where \`event_seq\` is not null order by \`event_seq\` asc limit 1`,
        mysqlLockFirstRow:
            `select \`event_seq\` as seq from \`${table}\` where \`event_seq\` is not null order by \`event_seq\` asc limit 1 for update`,
        mysqlMax: `select \`event_seq\` as seq from \`${table}\` where \`event_seq\` is not null order by \`event_seq\` desc limit 1 for update`,
        mysqlBootstrapLock: `select get_lock(${MYSQL_BOOTSTRAP_LOCK_NAME}, ${MYSQL_BOOTSTRAP_LOCK_WAIT_SECONDS}) as seq`,
        mysqlBootstrapRelease: `select release_lock(${MYSQL_BOOTSTRAP_LOCK_NAME}) as seq`,
    };
}

/**
 * The MySQL session lock's name, as SQL with one binding (the table): MySQL
 * lock names are server-wide, so the database is part of it, hashed to stay
 * inside the 64-character limit.
 */
const MYSQL_BOOTSTRAP_LOCK_NAME = `concat('os_event_seq_', left(sha2(concat(database(), '.', ?), 256), 40))`;

/** How long a first writer waits for another's turn, as InnoDB's default lock wait. */
const MYSQL_BOOTSTRAP_LOCK_WAIT_SECONDS = 50;

/** The open transactions (their handles) that hold the MySQL session lock, until released. */
const bootstrapLockHolders = new WeakMap<object, true>();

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
        // module's header rules out. Such a log's writers take the session
        // lock instead ("Where it does not reach").
        if (seqOf(await run(sql.mysqlFirstRow)) === null) {
            const handle = options.transaction;
            if (handle === null || (typeof handle !== 'object' && typeof handle !== 'function')) return undefined;
            if (!bootstrapLockHolders.has(handle)) {
                if (seqOf(await run(sql.mysqlBootstrapLock, [table])) !== 1) {
                    throw new Error(
                        `Could not take the turn to number the first ${table} row within ` +
                            `${MYSQL_BOOTSTRAP_LOCK_WAIT_SECONDS} s: another write is numbering it. Nothing was written; save again.`,
                    );
                }
                bootstrapLockHolders.set(handle, true);
            }
            // Under the session lock the first-row lock is still asked for: a
            // row another writer numbered since this transaction's snapshot
            // (committed, or inserted and waited on here) is then the turn
            // every later writer queues on, and no two writers ever hold the
            // gap at the top of the index at once.
        }
        await run(sql.mysqlLockFirstRow);
        return seqOf(await run(sql.mysqlMax)) ?? 0;
    }
    return undefined;
}

/**
 * Let go of the MySQL session lock {@link lockEventLogAndReadNewestSeq} took
 * for a log with no numbered row, on the transaction's own connection, when
 * this transaction holds it; otherwise nothing runs. The repository calls it
 * as its transaction callback ends, whatever the outcome, so the lock never
 * rides the connection back into the pool. A release that fails is reported
 * once at `error`: the connection keeps the lock, and the next first writer
 * handed that connection would number past it unserialized.
 */
export async function releaseEventLogBootstrapLock(engine: unknown, table: string, context?: unknown): Promise<void> {
    const { driver, options } = legacyOrganizationRowsRead(engine, table, context);
    const handle = options.transaction;
    if (handle === null || (typeof handle !== 'object' && typeof handle !== 'function')) return;
    if (!bootstrapLockHolders.delete(handle)) return;
    const execute = (driver as { execute?: (sql: string, params?: unknown[], opts?: unknown) => Promise<unknown> } | undefined)?.execute;
    if (typeof execute !== 'function') return;
    try {
        await execute.call(driver, eventLogLockStatements(table).mysqlBootstrapRelease, [table], { transaction: handle });
    } catch (error) {
        console.error(
            `[SysMetadataRepository] Could not release the session lock that numbers the first ${table} row: ` +
                `the pooled connection still holds it, and other writes of a first row wait on it until that ` +
                `connection closes. Restarting the process closes it.`,
            error,
        );
    }
}
