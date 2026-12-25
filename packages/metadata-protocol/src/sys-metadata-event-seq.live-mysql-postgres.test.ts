// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#42731] Concurrent saves of DIFFERENT metadata items, each in its own
 * transaction, on a LIVE PostgreSQL and a LIVE MySQL: every save lands, with
 * its own history row and its own `event_seq`.
 *
 * ## What this pins
 *
 * `SysMetadataRepository` numbers its event log `MAX(event_seq) + 1`. Two
 * transactions that read the newest number before either commits derived the
 * same one, the unique `(event_seq)` index refused the second history row,
 * and the second save rolled back whole: over HTTP, one save in every
 * concurrent pair of different items answered `409`. The number is now taken
 * under the event log's lock, held to commit (`sys-metadata-event-seq-lock.ts`):
 *
 *  - writer A is held open after its history row is inserted, before its
 *    commit; writer B, a save of another item, is observed blocked on a lock
 *    and then lands with the next number. Before the lock B read A's number,
 *    blocked on A's row in the unique index, and was refused once A
 *    committed: measured red on this file's first run against the unfixed
 *    store, on both dialects;
 *  - eight concurrent saves of different items (draft and published) all
 *    land, their numbers distinct and gap-free, on a log that already has
 *    rows AND on an empty one (MySQL takes a different turn there);
 *  - two concurrent creates of the SAME item still answer one success and one
 *    refusal, and the stored row is the winner's.
 *
 * ## The engine is this file's own
 *
 * `metadata-protocol` depends on no driver, so the repository runs over a
 * small engine of this file, one per dialect: equality `where` compiled to
 * SQL, a transaction per outermost `transaction()` on one pooled connection,
 * nested calls joining it through an ambient store, and `getDriverForObject`
 * answering a driver whose `execute` runs on that connection and answers the
 * dialect's own raw result shape (`{ rows }` for pg, `[rows, fields]` for
 * mysql2). Isolation, indexes and locks are the servers' own: PostgreSQL at
 * READ COMMITTED, MySQL (InnoDB) at REPEATABLE READ, their defaults.
 *
 * ## Provisioning
 *
 * The sibling live files' rules: `OS_TEST_POSTGRES_URL` / `OS_TEST_MYSQL_URL`
 * or a named SKIP per dialect, `OS_EXPECT_LIVE_DIALECT_MATRIX=1` turns a
 * missing URL into a failure, and everything runs in this file's own schema
 * (PostgreSQL) or database (MySQL), `currentLiveMysqlDatabase()`. CI runs it
 * in the temporal-conformance job's metadata-protocol step, whose
 * `live-mysql` / `live-postgres` filters select it by name.
 */

import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import pg from 'pg';
import mysql from 'mysql2/promise';

import {
    assertEngineDeleteDispatch,
    assertEngineFindOnePredicate,
    assertEngineUpdateDispatch,
    type MetaRef,
} from '@objectstack/metadata-core';
import { SysMetadataRepository, type SysMetadataEngine } from './sys-metadata-repository.js';
import { ensureMetadataOverlayIndexes } from './migrations/overlay-index.js';
import { currentLiveMysqlDatabase } from './migrations/live-mysql-database.testkit.js';
import type { EngineOrder } from './engine-order.testkit.js';

const PG_URL = process.env.OS_TEST_POSTGRES_URL;
const MYSQL_URL = process.env.OS_TEST_MYSQL_URL;
const EXPECT_LIVE = process.env.OS_EXPECT_LIVE_DIALECT_MATRIX === '1';
const HISTORY = 'sys_metadata_history';
const PKG = 'app.event_seq_owner';

if (EXPECT_LIVE && (!PG_URL || !MYSQL_URL)) {
    describe('metadata event log numbering, live dialects', () => {
        it('OS_TEST_POSTGRES_URL and OS_TEST_MYSQL_URL must both be set on a runner that declared them provisioned', () => {
            throw new Error(
                'OS_EXPECT_LIVE_DIALECT_MATRIX=1 without both live URLs: the concurrent saves of different items '
                    + 'would have been skipped on a dialect where they collide.',
            );
        });
    });
}

type Dialect = 'postgres' | 'mysql';
type Row = Record<string, unknown>;

/** One server connection, as the engine below needs it: a statement with `?` placeholders. */
interface Conn {
    run(sql: string, params: unknown[]): Promise<{ rows: Row[]; raw: unknown }>;
}

/** What a dialect gives the engine: identifier quoting, a pool-level connection, and a dedicated one per transaction. */
interface Backend {
    dialect: Dialect;
    q(identifier: string): string;
    pool: Conn;
    acquire(): Promise<Conn & { release(): void }>;
}

function pgConn(target: Pick<pg.PoolClient, 'query'>): Conn {
    return {
        async run(sql, params) {
            let n = 0;
            const result = await target.query(sql.replace(/\?/g, () => `$${++n}`), params);
            return { rows: result.rows, raw: result };
        },
    };
}

function mysqlConn(target: Pick<mysql.PoolConnection, 'query'>): Conn {
    return {
        async run(sql, params) {
            const result = await target.query(sql, params);
            const rows = Array.isArray(result[0]) ? (result[0] as Row[]) : [];
            return { rows, raw: result };
        },
    };
}

/** Equality `where` (plus `$and` / `$or` / `$in` / `$nin` / `$eq` / `$ne`) to SQL; any other operator throws, loudly. */
function compileWhere(b: Backend, where: Row, params: unknown[]): string {
    const parts: string[] = [];
    for (const [key, value] of Object.entries(where)) {
        if (value === undefined) continue;
        if (key === '$and' || key === '$or') {
            const clauses = (value as Row[]).map((c) => `(${compileWhere(b, c, params)})`);
            parts.push(clauses.length === 0 ? (key === '$and' ? '1=1' : '1=0') : clauses.join(key === '$and' ? ' AND ' : ' OR '));
            continue;
        }
        const column = b.q(key);
        if (value === null) {
            parts.push(`${column} IS NULL`);
        } else if (typeof value === 'object' && !Array.isArray(value)) {
            for (const [op, operand] of Object.entries(value as Row)) {
                if (op === '$in' || op === '$nin') {
                    const list = operand as unknown[];
                    if (list.length === 0) { parts.push(op === '$in' ? '1=0' : '1=1'); continue; }
                    params.push(...list);
                    parts.push(`${column} ${op === '$in' ? 'IN' : 'NOT IN'} (${list.map(() => '?').join(', ')})`);
                } else if (op === '$eq') {
                    if (operand === null) parts.push(`${column} IS NULL`);
                    else { params.push(operand); parts.push(`${column} = ?`); }
                } else if (op === '$ne') {
                    if (operand === null) parts.push(`${column} IS NOT NULL`);
                    else { params.push(operand); parts.push(`(${column} IS NULL OR ${column} <> ?)`); }
                } else {
                    throw new Error(`live engine: unsupported operator ${op} on ${key}`);
                }
            }
        } else {
            params.push(value);
            parts.push(`${column} = ?`);
        }
    }
    return parts.length === 0 ? '1=1' : parts.join(' AND ');
}

const SYS_METADATA_COLUMNS = [
    'id', 'type', 'name', 'package_id', 'bundle_member', 'metadata', 'checksum', 'state', 'version',
    'updated_at', 'updated_by', 'created_at', 'created_by', 'draft_changes',
];

/**
 * The engine. `afterHistoryInsert`, when set, runs after a history row is
 * inserted and before the statement's caller resumes: the place a test holds
 * a writer open with its row inserted and its transaction not committed.
 */
function makeLiveEngine(b: Backend) {
    const ambient = new AsyncLocalStorage<{ conn: Conn }>();
    const on = (context: unknown): Conn =>
        ((context as { transaction?: Conn } | undefined)?.transaction) ?? ambient.getStore()?.conn ?? b.pool;
    const hooks: { afterHistoryInsert?: (row: Row) => Promise<void> } = {};

    const driver = {
        dialectName: b.dialect,
        async listPhysicalColumns(table: string) {
            return table === 'sys_metadata' ? [...SYS_METADATA_COLUMNS] : [];
        },
        async execute(sql: string, params?: unknown[], options?: { transaction?: unknown }) {
            return (await on(options).run(sql, params ?? [])).raw;
        },
    };

    const engine = {
        hooks,
        async find(table: string, opts: { where: Row; limit?: number; orderBy?: EngineOrder; context?: unknown }) {
            const order = (opts.orderBy ?? []).map((key) => `${b.q(key.field)} ${key.order === 'desc' ? 'DESC' : 'ASC'}`).join(', ');
            const params: unknown[] = [];
            const limit = typeof opts.limit === 'number' ? ` LIMIT ${opts.limit}` : '';
            const { rows } = await on(opts.context).run(`SELECT * FROM ${b.q(table)} WHERE ${compileWhere(b, opts.where, params)}${order && ` ORDER BY ${order}`}${limit}`, params);
            // As the platform's engine answers: numbers, not the drivers' decimal strings.
            return rows.map((r) => ({
                ...r,
                ...(r.event_seq != null ? { event_seq: Number(r.event_seq) } : {}),
                ...(r.version != null ? { version: Number(r.version) } : {}),
            }));
        },
        async findOne(table: string, opts: { where: Row; context?: unknown }) {
            assertEngineFindOnePredicate(table, opts);
            return (await engine.find(table, { ...opts, limit: 1 }))[0] ?? null;
        },
        async insert(table: string, data: Row, opts?: { context?: unknown }) {
            const row: Row = { id: randomUUID(), ...data };
            const keys = Object.keys(row);
            await on(opts?.context).run(
                `INSERT INTO ${b.q(table)} (${keys.map((k) => b.q(k)).join(', ')}) VALUES (${keys.map(() => '?').join(', ')})`,
                keys.map((k) => row[k]),
            );
            if (table === HISTORY && hooks.afterHistoryInsert) await hooks.afterHistoryInsert(row);
            return { id: row.id as string };
        },
        async update(table: string, data: Row, opts: { where: Row; context?: unknown }) {
            assertEngineUpdateDispatch(data, opts);
            const keys = Object.keys(data);
            const params: unknown[] = keys.map((k) => data[k]);
            await on(opts.context).run(`UPDATE ${b.q(table)} SET ${keys.map((k) => `${b.q(k)} = ?`).join(', ')} WHERE ${compileWhere(b, opts.where, params)}`, params);
            return { id: String(opts.where.id) };
        },
        async delete(table: string, opts: { where: Row; context?: unknown }) {
            assertEngineDeleteDispatch(opts);
            const params: unknown[] = [];
            await on(opts.context).run(`DELETE FROM ${b.q(table)} WHERE ${compileWhere(b, opts.where, params)}`, params);
            return { deleted: 1 };
        },
        async transaction<T>(cb: (ctx: any, info: { owned: boolean }) => Promise<T>, base?: any): Promise<T> {
            const open = ambient.getStore();
            if (open) return cb({ ...(base ?? {}), transaction: open.conn }, { owned: false });
            const conn = await b.acquire();
            try {
                await conn.run('BEGIN', []);
                const result = await ambient.run({ conn }, () => cb({ ...(base ?? {}), transaction: conn }, { owned: true }));
                await conn.run('COMMIT', []);
                return result;
            } catch (e) {
                await conn.run('ROLLBACK', []);
                throw e;
            } finally {
                conn.release();
            }
        },
        getDriverForObject: (object: string) => (object.startsWith('sys_metadata') ? driver : undefined),
        txStore: { getStore: () => { const s = ambient.getStore(); return s ? { transaction: s.conn } : undefined; } },
    };
    return engine;
}

/** A promise and the function that settles it. */
function gate(): { wait: Promise<void>; open: () => void } {
    let open!: () => void;
    const wait = new Promise<void>((resolve) => { open = resolve; });
    return { wait, open };
}

/** Settle without throwing: the value, or the error. */
const outcome = <T>(p: Promise<T>) => p.then((value) => ({ ok: true as const, value }), (error: unknown) => ({ ok: false as const, error }));

/** A live cell: how to provision it, and how to ask the server whether one of this file's sessions waits on a lock. */
interface Cell {
    dialect: Dialect;
    url: string | undefined;
    setup(): Promise<{ backend: Backend; waitingOnLock(): Promise<number>; describeServer(): Promise<string>; teardown(): Promise<void> }>;
}

const APP_NAME = `os_evseq_${process.pid}`;

const CELLS: Cell[] = [
    {
        dialect: 'postgres',
        url: PG_URL,
        async setup() {
            const schema = currentLiveMysqlDatabase();
            const admin = new pg.Client({ connectionString: PG_URL });
            await admin.connect();
            await admin.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
            await admin.query(`CREATE SCHEMA "${schema}"`);
            const pool = new pg.Pool({ connectionString: PG_URL, max: 12, application_name: APP_NAME, options: `-c search_path="${schema}"` });
            const backend: Backend = {
                dialect: 'postgres',
                q: (id) => `"${id}"`,
                pool: pgConn(pool),
                async acquire() {
                    const client = await pool.connect();
                    return { ...pgConn(client), release: () => client.release() };
                },
            };
            await pool.query(
                'CREATE TABLE sys_metadata (id TEXT PRIMARY KEY, type TEXT NOT NULL, name TEXT NOT NULL, package_id TEXT, '
                    + 'bundle_member TEXT, metadata TEXT NOT NULL, checksum TEXT, state TEXT, version INTEGER, updated_at TEXT, '
                    + 'updated_by TEXT, created_at TEXT, created_by TEXT, draft_changes TEXT)',
            );
            await pool.query(
                `CREATE TABLE ${HISTORY} (id TEXT PRIMARY KEY, type TEXT, name TEXT, version NUMERIC(65,30), `
                    + 'operation_type TEXT, metadata TEXT, checksum TEXT, previous_checksum TEXT, change_note TEXT, source TEXT, '
                    + 'package_id TEXT, recorded_by TEXT, recorded_at TEXT, event_seq NUMERIC(65,30))',
            );
            // The platform's two unique keys on the log, as `SqlDriver` builds them.
            await pool.query(`CREATE UNIQUE INDEX uniq_${HISTORY}_event_seq ON ${HISTORY} (event_seq)`);
            await pool.query(`CREATE UNIQUE INDEX uniq_${HISTORY}_type_name_version ON ${HISTORY} (type, name, version)`);
            await ensureMetadataOverlayIndexes((sql) => pool.query(sql), undefined, { client: 'pg' });
            return {
                backend,
                async waitingOnLock() {
                    const { rows } = await admin.query(
                        "SELECT count(*)::int AS n FROM pg_stat_activity WHERE application_name = $1 AND wait_event_type = 'Lock'",
                        [APP_NAME],
                    );
                    return rows[0].n as number;
                },
                async describeServer() {
                    const { rows } = await pool.query("SELECT version() AS v, current_setting('transaction_isolation') AS iso");
                    return `${String(rows[0].v).split(',')[0]} isolation=${rows[0].iso}`;
                },
                async teardown() {
                    await pool.end();
                    await admin.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
                    await admin.end();
                },
            };
        },
    },
    {
        dialect: 'mysql',
        url: MYSQL_URL,
        async setup() {
            const database = currentLiveMysqlDatabase();
            const admin = await mysql.createConnection(MYSQL_URL!);
            await admin.query(`DROP DATABASE IF EXISTS \`${database}\``);
            await admin.query(`CREATE DATABASE \`${database}\``);
            const url = new URL(MYSQL_URL!);
            url.pathname = `/${database}`;
            const pool = mysql.createPool({ uri: url.toString(), connectionLimit: 12 });
            const backend: Backend = {
                dialect: 'mysql',
                q: (id) => `\`${id}\``,
                pool: mysqlConn(pool),
                async acquire() {
                    const conn = await pool.getConnection();
                    return { ...mysqlConn(conn), release: () => conn.release() };
                },
            };
            await pool.query(
                'CREATE TABLE sys_metadata (id VARCHAR(64) PRIMARY KEY, type VARCHAR(100) NOT NULL, name VARCHAR(255) NOT NULL, '
                    + 'package_id VARCHAR(255), bundle_member VARCHAR(255), metadata TEXT NOT NULL, checksum VARCHAR(80), state VARCHAR(20), '
                    + 'version INT, updated_at VARCHAR(40), updated_by VARCHAR(255), created_at VARCHAR(40), created_by VARCHAR(255), '
                    + 'draft_changes TEXT) ENGINE=InnoDB',
            );
            await pool.query(
                `CREATE TABLE ${HISTORY} (id VARCHAR(64) PRIMARY KEY, type VARCHAR(100), name VARCHAR(255), version DECIMAL(65,30), `
                    + 'operation_type VARCHAR(40), metadata TEXT, checksum VARCHAR(80), previous_checksum TEXT, change_note TEXT, source TEXT, '
                    + 'package_id TEXT, recorded_by VARCHAR(255), recorded_at VARCHAR(40), event_seq DECIMAL(65,30), '
                    + `UNIQUE KEY uniq_${HISTORY}_event_seq (event_seq), `
                    + `UNIQUE KEY uniq_${HISTORY}_type_name_version (type, name, version)) ENGINE=InnoDB`,
            );
            return {
                backend,
                async waitingOnLock() {
                    // An InnoDB lock request of this file's database that waits.
                    const [rows] = await admin.query(
                        'SELECT count(*) AS n FROM performance_schema.data_lock_waits w JOIN performance_schema.data_locks l '
                            + 'ON l.ENGINE_LOCK_ID = w.REQUESTING_ENGINE_LOCK_ID WHERE l.OBJECT_SCHEMA = ?',
                        [database],
                    );
                    return Number((rows as Row[])[0].n);
                },
                async describeServer() {
                    const [rows] = await pool.query('SELECT VERSION() AS v, @@transaction_isolation AS iso');
                    return `MySQL ${(rows as Row[])[0].v} isolation=${(rows as Row[])[0].iso}`;
                },
                async teardown() {
                    await pool.end();
                    await admin.query(`DROP DATABASE IF EXISTS \`${database}\``);
                    await admin.end();
                },
            };
        },
    },
];

for (const cell of CELLS) {
    describe.skipIf(!cell.url)(`concurrent saves of different metadata items, LIVE ${cell.dialect}`, () => {
        let live: Awaited<ReturnType<Cell['setup']>>;
        let engine: ReturnType<typeof makeLiveEngine>;
        let repo: SysMetadataRepository;
        let n = 0;

        beforeAll(async () => {
            live = await cell.setup();
        });

        afterAll(async () => {
            await live?.teardown();
        });

        beforeEach(async () => {
            await live.backend.pool.run('DELETE FROM sys_metadata', []);
            await live.backend.pool.run(`DELETE FROM ${HISTORY}`, []);
            engine = makeLiveEngine(live.backend);
            repo = new SysMetadataRepository({ engine: engine as unknown as SysMetadataEngine });
        });

        const freshName = () => `seq_dash_${++n}_${randomUUID().slice(0, 8)}`;
        const refOf = (name: string) => ({ type: 'dashboard', name, org: 'env' }) as MetaRef;
        const save = (name: string, state: 'active' | 'draft' = 'active') =>
            repo.put(refOf(name), { name, label: name, widgets: [] }, { parentVersion: null, actor: null, state, packageId: PKG });

        const historyOf = async (names: string[]) => {
            const { rows } = await live.backend.pool.run(
                `SELECT ${live.backend.q('name')} AS name, ${live.backend.q('event_seq')} AS seq FROM ${HISTORY} WHERE ${live.backend.q('name')} IN (${names.map(() => '?').join(', ')})`,
                names,
            );
            return rows.map((r) => ({ name: String(r.name), seq: Number(r.seq) })).sort((x, y) => x.seq - y.seq);
        };

        /** True once one of this file's sessions waits on a lock, false when `settled` resolves first or 5 s pass. */
        async function blockedOnLock(settled: Promise<unknown>): Promise<boolean> {
            let done = false;
            void settled.then(() => { done = true; }, () => { done = true; });
            const deadline = Date.now() + 5_000;
            while (!done && Date.now() < deadline) {
                if ((await live.waitingOnLock()) > 0) return true;
                await new Promise((r) => setTimeout(r, 20));
            }
            return false;
        }

        it(`is pointed at a real ${cell.dialect} at its default isolation`, async () => {
            const server = await live.describeServer();
            // eslint-disable-next-line no-console
            console.log(`[event-seq] live ${server}`);
            expect(server).toMatch(cell.dialect === 'postgres' ? /PostgreSQL .*isolation=read committed/ : /MySQL .*isolation=REPEATABLE-READ/);
        });

        it('a save of another item, started while the first is inserted and not committed, waits and lands with the next number', async () => {
            await save(freshName()); // the log has a numbered row
            const first = freshName();
            const second = freshName();
            const hold = gate();
            const inserted = gate();
            engine.hooks.afterHistoryInsert = async (row) => {
                if (row.name !== first) return;
                inserted.open();
                await hold.wait;
            };
            const a = outcome(save(first));
            await inserted.wait;
            const b = outcome(save(second));
            const bWaited = await blockedOnLock(b);
            hold.open();
            const [ra, rb] = await Promise.all([a, b]);
            engine.hooks.afterHistoryInsert = undefined;

            // Before the lock: B read A's number, waited on A's row in the
            // unique index, and was refused once A committed (rb.ok false).
            expect({ bWaited, a: ra.ok, b: rb.ok, error: rb.ok ? undefined : String((rb as { error: unknown }).error) })
                .toEqual({ bWaited: true, a: true, b: true, error: undefined });
            const seqA = (ra as { value: { seq: number } }).value.seq;
            const seqB = (rb as { value: { seq: number } }).value.seq;
            expect(seqB).toBe(seqA + 1);
            expect(await historyOf([first, second])).toEqual([{ name: first, seq: seqA }, { name: second, seq: seqB }]);
        }, 60_000);

        for (const log of ['a log with rows', 'an empty log'] as const) {
            it(`eight concurrent saves of different items, draft and published, all land on ${log}, numbered without a gap`, async () => {
                if (log === 'a log with rows') await save(freshName());
                const { rows: before } = await live.backend.pool.run(`SELECT max(${live.backend.q('event_seq')}) AS m FROM ${HISTORY}`, []);
                const base = before[0].m == null ? 0 : Number(before[0].m);
                for (let round = 0; round < 3; round++) {
                    const names = Array.from({ length: 8 }, () => freshName());
                    const results = await Promise.all(names.map((name, i) => outcome(save(name, i % 2 === 0 ? 'active' : 'draft'))));
                    const refused = results.filter((r) => !r.ok).map((r) => String((r as { error: unknown }).error));
                    expect(refused).toEqual([]);
                    const history = await historyOf(names);
                    expect(history.map((h) => h.seq)).toEqual(Array.from({ length: 8 }, (_, i) => base + round * 8 + i + 1));
                    const answered = new Map(names.map((name, i) => [name, (results[i] as { value: { seq: number } }).value.seq]));
                    for (const h of history) expect(answered.get(h.name)).toBe(h.seq);
                }
            }, 60_000);
        }

        it('two concurrent creates of the SAME item: one lands, the other is refused, and the row is the winner\'s', async () => {
            await save(freshName());
            for (let round = 0; round < 3; round++) {
                const name = freshName();
                const results = await Promise.all([outcome(save(name)), outcome(save(name))]);
                expect(results.filter((r) => r.ok)).toHaveLength(1);
                const { rows } = await live.backend.pool.run(
                    `SELECT ${live.backend.q('checksum')} AS c FROM sys_metadata WHERE ${live.backend.q('name')} = ?`,
                    [name],
                );
                const winner = results.find((r) => r.ok) as { value: { version: string } };
                expect(rows.map((r) => r.c)).toEqual([winner.value.version]);
                expect((await historyOf([name])).length).toBe(1);
            }
        }, 60_000);
    });
}
