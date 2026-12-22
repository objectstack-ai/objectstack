// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #42731 — inside a transaction on PostgreSQL or MySQL, the event log's next
 * number is read under a lock held to commit (`sys-metadata-event-seq-lock.ts`).
 *
 * This file pins the statements, their order, the connection they run on and
 * where nothing runs, against a recording stand-in driver; and, through the
 * repository, that `put` numbers its history row from the locked read and
 * lets MySQL's empty-log session lock go however the write ends. Whether two
 * real transactions then stop colliding is the live file's question
 * (`sys-metadata-event-seq.live-mysql-postgres.test.ts`): no stand-in can
 * answer it.
 */

import { describe, it, expect } from 'vitest';
import { assertEngineDeleteDispatch, assertEngineFindOnePredicate, assertEngineUpdateDispatch } from '@objectstack/metadata-core';
import { SysMetadataRepository } from './sys-metadata-repository.js';
import {
    EVENT_LOG_ADVISORY_LOCK_SQL,
    eventLogLockKey,
    eventLogLockStatements,
    lockEventLogAndReadNewestSeq,
    releaseEventLogBootstrapLock,
} from './sys-metadata-event-seq-lock.js';
import { metadataNameLockKey } from './sys-metadata-name-lock.js';

type Row = Record<string, unknown>;
const HISTORY = 'sys_metadata_history';
const SQL = eventLogLockStatements(HISTORY);

interface Call { sql: string; params: unknown[]; transaction: unknown }

/**
 * A raw-SQL seam that records every statement and answers in the dialect's
 * own result shape: `{ rows }` (pg) or `[rows, fields]` (mysql2), the numbers
 * as the decimal strings both drivers return for `NUMERIC(65,30)`.
 */
function recordingDriver(dialectName: 'postgres' | 'mysql' | 'sqlite', answers: { newest: () => number | null; getLock?: number }) {
    const calls: Call[] = [];
    const shape = (rows: Row[]) => (dialectName === 'mysql' ? [rows, []] : { rows });
    const seq = (n: number | null) => (n === null ? null : `${n}.000000000000000000000000000000`);
    const driver = {
        dialectName,
        calls,
        async execute(sql: string, params: unknown[] = [], opts?: { transaction?: unknown }) {
            calls.push({ sql, params, transaction: opts?.transaction });
            if (sql === EVENT_LOG_ADVISORY_LOCK_SQL) return shape([{ pg_advisory_xact_lock: '' }]);
            if (sql === SQL.mysqlBootstrapLock) return shape([{ seq: answers.getLock ?? 1 }]);
            if (sql === SQL.mysqlBootstrapRelease) return shape([{ seq: 1 }]);
            if (sql === SQL.mysqlFirstRow || sql === SQL.mysqlLockFirstRow) {
                return shape(answers.newest() === null ? [] : [{ seq: seq(1) }]);
            }
            if (sql === SQL.postgresMax) return shape([{ seq: seq(answers.newest()) }]);
            if (sql === SQL.mysqlMax) return shape(answers.newest() === null ? [] : [{ seq: seq(answers.newest()) }]);
            return shape([]);
        },
    };
    return driver;
}

/** An engine as far as the lock reads it: the driver for the log, no ambient store. */
const engineOver = (driver: unknown) => ({ getDriverForObject: (object: string) => (object === HISTORY ? driver : undefined) });

const TRX = { id: 'trx_1' };

describe('#42731 — the event log lock, per dialect', () => {
    it('PostgreSQL: the advisory lock on the log key, then the newest number, both on the transaction', async () => {
        const driver = recordingDriver('postgres', { newest: () => 41 });
        expect(await lockEventLogAndReadNewestSeq(engineOver(driver), HISTORY, { transaction: TRX })).toBe(41);
        expect(driver.calls).toEqual([
            { sql: EVENT_LOG_ADVISORY_LOCK_SQL, params: [eventLogLockKey(HISTORY)], transaction: TRX },
            { sql: SQL.postgresMax, params: [], transaction: TRX },
        ]);
    });

    it('PostgreSQL: an empty log answers 0, so the first number is 1', async () => {
        const driver = recordingDriver('postgres', { newest: () => null });
        expect(await lockEventLogAndReadNewestSeq(engineOver(driver), HISTORY, { transaction: TRX })).toBe(0);
    });

    it("the log's key is its own: never a name lock's key", () => {
        expect(eventLogLockKey(HISTORY)).not.toBe(metadataNameLockKey({ type: 'event_seq', name: HISTORY }));
        expect(BigInt(eventLogLockKey(HISTORY))).toBeGreaterThanOrEqual(-(2n ** 63n));
        expect(BigInt(eventLogLockKey(HISTORY))).toBeLessThan(2n ** 63n);
    });

    it('MySQL, a log with rows: the first numbered row locked, then the newest read by a locking read; no session lock', async () => {
        const driver = recordingDriver('mysql', { newest: () => 7 });
        expect(await lockEventLogAndReadNewestSeq(engineOver(driver), HISTORY, { transaction: TRX })).toBe(7);
        expect(driver.calls.map((c) => c.sql)).toEqual([SQL.mysqlFirstRow, SQL.mysqlLockFirstRow, SQL.mysqlMax]);
        expect(driver.calls.every((c) => c.transaction === TRX)).toBe(true);
        expect(SQL.mysqlLockFirstRow).toMatch(/order by `event_seq` asc limit 1 for update$/);
        expect(SQL.mysqlMax).toMatch(/order by `event_seq` desc limit 1 for update$/);
    });

    it('MySQL, an empty log: the session lock first, once per transaction, and released once on the same connection', async () => {
        const driver = recordingDriver('mysql', { newest: () => null });
        const engine = engineOver(driver);
        const trx = { id: 'trx_empty' };
        expect(await lockEventLogAndReadNewestSeq(engine, HISTORY, { transaction: trx })).toBe(0);
        expect(await lockEventLogAndReadNewestSeq(engine, HISTORY, { transaction: trx })).toBe(0);
        expect(driver.calls.map((c) => c.sql)).toEqual([
            SQL.mysqlFirstRow, SQL.mysqlBootstrapLock, SQL.mysqlLockFirstRow, SQL.mysqlMax,
            SQL.mysqlFirstRow, SQL.mysqlLockFirstRow, SQL.mysqlMax,
        ]);
        expect(driver.calls[1].params).toEqual([HISTORY]);

        await releaseEventLogBootstrapLock(engine, HISTORY, { transaction: trx });
        await releaseEventLogBootstrapLock(engine, HISTORY, { transaction: trx });
        const releases = driver.calls.filter((c) => c.sql === SQL.mysqlBootstrapRelease);
        expect(releases).toEqual([{ sql: SQL.mysqlBootstrapRelease, params: [HISTORY], transaction: trx }]);
    });

    it('MySQL, an empty log whose session lock is not granted: refused, and nothing is numbered', async () => {
        const driver = recordingDriver('mysql', { newest: () => null, getLock: 0 });
        await expect(lockEventLogAndReadNewestSeq(engineOver(driver), HISTORY, { transaction: { id: 'trx_busy' } }))
            .rejects.toThrow(/Could not take the turn to number the first sys_metadata_history row/);
        expect(driver.calls.map((c) => c.sql)).toEqual([SQL.mysqlFirstRow, SQL.mysqlBootstrapLock]);
    });

    it('releases nothing for a transaction that took no session lock', async () => {
        const driver = recordingDriver('mysql', { newest: () => 3 });
        await releaseEventLogBootstrapLock(engineOver(driver), HISTORY, { transaction: { id: 'trx_rows' } });
        expect(driver.calls).toEqual([]);
    });

    it.each([
        ['no transaction', recordingDriver('postgres', { newest: () => 1 }), undefined],
        ['SQLite', recordingDriver('sqlite', { newest: () => 1 }), { transaction: TRX }],
    ] as const)('%s: no statement runs, and the caller reads the newest number its own way', async (_label, driver, context) => {
        expect(await lockEventLogAndReadNewestSeq(engineOver(driver), HISTORY, context)).toBeUndefined();
        expect(driver.calls).toEqual([]);
    });

    it('names only the event log table', async () => {
        const driver = recordingDriver('postgres', { newest: () => 1 });
        await expect(lockEventLogAndReadNewestSeq(engineOver(driver), 'sys_metadata', { transaction: TRX })).rejects.toThrow(/not an event log table/);
        expect(driver.calls).toEqual([]);
    });
});

/** The repository over a stand-in engine with one transaction handle per call, and the recording driver for the log. */
function repositoryOver(dialect: 'postgres' | 'mysql', opts: { failHistoryInsert?: boolean } = {}) {
    const rows: Row[] = [];
    const history: Row[] = [];
    let historyScans = 0;
    let trxCount = 0;
    const newest = () => (history.length === 0 ? null : Math.max(...history.map((h) => Number(h.event_seq))));
    const driver = recordingDriver(dialect, { newest });
    const matches = (r: Row, where: Row) => Object.entries(where).every(([k, v]) => {
        if (k.startsWith('$')) throw new Error(`stand-in engine: unsupported operator ${k}`);
        return v === undefined || r[k] === v;
    });
    const engine = {
        getDriverForObject: (object: string) => (object.startsWith('sys_metadata') ? driver : undefined),
        async find(table: string, q: { where: Row; limit?: number }) {
            if (table === HISTORY && Object.keys(q.where).length === 0) historyScans += 1;
            const found = (table === HISTORY ? history : rows).filter((r) => matches(r, q.where));
            const page = typeof q?.limit === 'number' ? found.slice(0, q.limit) : found;
            return page.map((r) => ({ ...r }));
        },
        async findOne(table: string, q: { where: Row }) {
            assertEngineFindOnePredicate(table, q);
            const r = (table === HISTORY ? history : rows).find((x) => matches(x, q.where));
            return r ? { ...r } : null;
        },
        async insert(table: string, data: Row) {
            if (table === HISTORY) {
                if (opts.failHistoryInsert) throw new Error('connection lost');
                history.push({ ...data });
            } else {
                rows.push({ id: `r_${rows.length + 1}`, ...data });
            }
            return { id: String(data.id ?? `r_${rows.length}`) };
        },
        async update(_table: string, data: Row, q: { where: Row }) {
            assertEngineUpdateDispatch(data, q);
            const r = rows.find((x) => matches(x, q.where));
            if (r) Object.assign(r, data);
            return { id: String(q.where.id) };
        },
        async delete(_table: string, q: { where: Row }) {
            assertEngineDeleteDispatch(q);
            return { deleted: 0 };
        },
        async transaction<T>(cb: (ctx: unknown, info: { owned: boolean }) => Promise<T>) {
            return cb({ transaction: { id: `trx_${++trxCount}` } }, { owned: true });
        },
    };
    const repo = new SysMetadataRepository({ engine: engine as never });
    return { repo, driver, history, scans: () => historyScans };
}

const ref = (name: string) => ({ org: 'org_alpha', type: 'view' as const, name });
const view = (name: string) => ({ name, label: name, object: 'case', columns: [{ field: 'name' }] });

describe('#42731 — the repository numbers its history row from the locked read', () => {
    it.each(['postgres', 'mysql'] as const)('%s: each put takes the lock in its own transaction and stores newest + 1', async (dialect) => {
        const h = repositoryOver(dialect);
        const first = await h.repo.put(ref('grid_a'), view('grid_a'), { parentVersion: null, actor: null, state: 'draft' });
        const second = await h.repo.put(ref('grid_b'), view('grid_b'), { parentVersion: null, actor: null, state: 'draft' });

        expect([first.seq, second.seq]).toEqual([1, 2]);
        expect(h.history.map((r) => [r.name, r.event_seq])).toEqual([['grid_a', 1], ['grid_b', 2]]);
        // The whole-log scan the unlocked path reads is not asked for.
        expect(h.scans()).toBe(0);
        const read = dialect === 'postgres' ? SQL.postgresMax : SQL.mysqlMax;
        const reads = h.driver.calls.filter((c) => c.sql === read);
        expect(reads.map((c) => (c.transaction as { id: string }).id)).toHaveLength(2);
        expect(new Set(reads.map((c) => c.transaction)).size).toBe(2);
    });

    it("MySQL, an empty log: the session lock is released on the write's own connection, once", async () => {
        const h = repositoryOver('mysql');
        await h.repo.put(ref('grid_a'), view('grid_a'), { parentVersion: null, actor: null, state: 'draft' });
        const taken = h.driver.calls.filter((c) => c.sql === SQL.mysqlBootstrapLock);
        const released = h.driver.calls.filter((c) => c.sql === SQL.mysqlBootstrapRelease);
        expect(taken).toHaveLength(1);
        expect(released).toHaveLength(1);
        expect(released[0].transaction).toBe(taken[0].transaction);
        expect(h.driver.calls[h.driver.calls.length - 1]?.sql).toBe(SQL.mysqlBootstrapRelease);
    });

    it('MySQL, an empty log: a write that fails after numbering still releases the session lock', async () => {
        const h = repositoryOver('mysql', { failHistoryInsert: true });
        await expect(h.repo.put(ref('grid_a'), view('grid_a'), { parentVersion: null, actor: null, state: 'draft' }))
            .rejects.toThrow('connection lost');
        const taken = h.driver.calls.filter((c) => c.sql === SQL.mysqlBootstrapLock);
        const released = h.driver.calls.filter((c) => c.sql === SQL.mysqlBootstrapRelease);
        expect(taken).toHaveLength(1);
        expect(released.map((c) => c.transaction)).toEqual([taken[0].transaction]);
    });
});
