// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#39998 follow-up] Two writers of one metadata name, interleaved on a LIVE
 * PostgreSQL at its default isolation, READ COMMITTED.
 *
 * ## What this pins
 *
 * A create (`createOnly`) asks "no row of this name in the target package, in
 * ANY lifecycle", and asks it again inside the put's transaction
 * (`refusalAt` of `SysMetadataRepository.put`). Under READ COMMITTED that re-read sees only rows
 * committed before it ran. A writer of the OTHER lifecycle (a draft against a
 * published create, or the reverse) that commits between the re-read and the
 * insert was not seen, and the create landed beside it: the per-lifecycle
 * unique indexes cannot refuse it, because a draft beside its published row
 * is the ordinary edit flow.
 *
 * The store now serializes the writers of one name: every put, which asks the
 * create's check inside itself, first takes a transaction-scoped lock on the name
 * (`sys-metadata-name-lock.ts`). So the second writer waits for the first to
 * commit and then reads its row:
 *
 *  - two creates of one name in two lifecycles: exactly one lands, the other is
 *    refused with the create-only marker naming the winner's lifecycle, in
 *    both orders;
 *  - a plain (not create-only) draft save of the name waits for the create
 *    and lands after it, the legal first-draft-over-published edit;
 *  - a create of the same name in ANOTHER package still saves (ADR-0150
 *    D2/D9: an item is its (package, name)).
 *
 * ## The interleaving
 *
 * Writer A's in-transaction check is held open AFTER its re-read and BEFORE
 * its put, by a gate. Writer B then runs. Before the lock, B ran to its commit
 * while A waited, and A's put inserted beside B's row: measured red on this
 * file's first run against the unfixed store. With the lock, B is observed
 * blocked on it (`pg_stat_activity`) and A is released.
 *
 * ## The engine is this file's own, over `pg`
 *
 * `metadata-protocol` depends on no driver, so the repository runs over a
 * small engine of this file: equality `where` compiled to SQL, a transaction
 * per outermost `transaction()` on one pooled connection, nested calls joining
 * it through an ambient store, and `getDriverForObject` answering a
 * `postgres` driver whose `execute` runs on that connection. The isolation,
 * the indexes (`ensureMetadataOverlayIndexes`, the runtime migration) and the
 * lock are PostgreSQL's own.
 *
 * ## Provisioning
 *
 * The sibling live files' rules: `OS_TEST_POSTGRES_URL` or a named SKIP,
 * `OS_EXPECT_LIVE_DIALECT_MATRIX=1` turns a missing URL into a failure, and
 * everything runs in this file's own schema. CI runs it in the
 * metadata-protocol live step, whose `live-postgres` filter selects it by name.
 */

import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import pg from 'pg';

import {
    assertEngineDeleteDispatch,
    assertEngineFindOnePredicate,
    assertEngineUpdateDispatch,
    type MetaRef,
} from '@objectstack/metadata-core';
import { SysMetadataRepository, type SysMetadataEngine } from './sys-metadata-repository.js';
import { CreateOnlyTaken, createOnlyTaken, type CreateOnlyHeadReader } from './protocol-save-conflict.js';
import { ensureMetadataOverlayIndexes } from './migrations/overlay-index.js';
import { currentLiveMysqlDatabase } from './migrations/live-mysql-database.testkit.js';
import type { EngineOrder } from './engine-order.testkit.js';

const PG_URL = process.env.OS_TEST_POSTGRES_URL;
const EXPECT_LIVE = process.env.OS_EXPECT_LIVE_DIALECT_MATRIX === '1';
const SCHEMA = currentLiveMysqlDatabase();

const PKG_A = 'app.owner_a';
const PKG_B = 'app.owner_b';

if (!PG_URL && EXPECT_LIVE) {
    describe('sys_metadata name lock, live PostgreSQL', () => {
        it('OS_TEST_POSTGRES_URL must be set: this runner declared it provisioned a server', () => {
            throw new Error(
                'OS_EXPECT_LIVE_DIALECT_MATRIX=1 without OS_TEST_POSTGRES_URL: the interleaved create-only writers '
                    + 'would have been skipped, and PostgreSQL READ COMMITTED is the store they race on.',
            );
        });
    });
}

type Queryable = Pick<pg.PoolClient, 'query'>;

/** Equality `where` (plus `$and` / `$or` / `$in` / `$nin`) to SQL; any other operator throws, loudly. */
function compileWhere(where: Record<string, unknown>, params: unknown[]): string {
    const parts: string[] = [];
    for (const [key, value] of Object.entries(where)) {
        if (value === undefined) continue;
        if (key === '$and' || key === '$or') {
            const clauses = (value as Array<Record<string, unknown>>).map((c) => `(${compileWhere(c, params)})`);
            parts.push(clauses.length === 0 ? (key === '$and' ? 'TRUE' : 'FALSE') : clauses.join(key === '$and' ? ' AND ' : ' OR '));
            continue;
        }
        const column = `"${key}"`;
        if (value === null) {
            parts.push(`${column} IS NULL`);
        } else if (typeof value === 'object' && !Array.isArray(value)) {
            const ops = value as Record<string, unknown>;
            for (const [op, operand] of Object.entries(ops)) {
                if (op === '$in' || op === '$nin') {
                    params.push(operand);
                    parts.push(op === '$in' ? `${column} = ANY($${params.length})` : `NOT (${column} = ANY($${params.length}))`);
                } else if (op === '$eq') {
                    if (operand === null) parts.push(`${column} IS NULL`);
                    else { params.push(operand); parts.push(`${column} = $${params.length}`); }
                } else if (op === '$ne') {
                    if (operand === null) parts.push(`${column} IS NOT NULL`);
                    else { params.push(operand); parts.push(`${column} IS DISTINCT FROM $${params.length}`); }
                } else {
                    throw new Error(`live engine: unsupported operator ${op} on ${key}`);
                }
            }
        } else {
            params.push(value);
            parts.push(`${column} = $${params.length}`);
        }
    }
    return parts.length === 0 ? 'TRUE' : parts.join(' AND ');
}

const SYS_METADATA_COLUMNS = [
    'id', 'type', 'name', 'package_id', 'bundle_member', 'metadata', 'checksum', 'state', 'version',
    'updated_at', 'updated_by', 'created_at', 'created_by', 'draft_changes',
];

function makeLiveEngine(pool: pg.Pool) {
    const ambient = new AsyncLocalStorage<{ client: pg.PoolClient }>();
    const on = (context: unknown): Queryable =>
        ((context as { transaction?: pg.PoolClient } | undefined)?.transaction) ?? ambient.getStore()?.client ?? pool;

    const driver = {
        dialectName: 'postgres',
        async listPhysicalColumns(table: string) {
            return table === 'sys_metadata' ? [...SYS_METADATA_COLUMNS] : [];
        },
        async execute(sql: string, params?: unknown[], options?: { transaction?: unknown }) {
            let n = 0;
            const text = sql.replace(/\?/g, () => `$${++n}`);
            const result = await on(options).query(text, params ?? []);
            return result.rows;
        },
    };

    const engine = {
        async find(table: string, opts: { where: Record<string, unknown>; limit?: number; orderBy?: EngineOrder; context?: unknown }) {
            const order = (opts.orderBy ?? []).map((key) => `"${key.field}" ${key.order === 'desc' ? 'DESC' : 'ASC'}`).join(', ');
            const params: unknown[] = [];
            const limit = typeof opts.limit === 'number' ? ` LIMIT ${opts.limit}` : '';
            const { rows } = await on(opts.context).query(`SELECT * FROM "${table}" WHERE ${compileWhere(opts.where, params)}${order && ` ORDER BY ${order}`}${limit}`, params);
            return rows;
        },
        async findOne(table: string, opts: { where: Record<string, unknown>; context?: unknown }) {
            assertEngineFindOnePredicate(table, opts);
            return (await engine.find(table, { ...opts, limit: 1 }))[0] ?? null;
        },
        async insert(table: string, data: Record<string, unknown>, opts?: { context?: unknown }) {
            const row: Record<string, unknown> = { id: randomUUID(), ...data };
            const keys = Object.keys(row);
            const { rows } = await on(opts?.context).query(
                `INSERT INTO "${table}" (${keys.map((k) => `"${k}"`).join(', ')}) VALUES (${keys.map((_, i) => `$${i + 1}`).join(', ')}) RETURNING id`,
                keys.map((k) => row[k]),
            );
            return { id: rows[0].id as string };
        },
        async update(table: string, data: Record<string, unknown>, opts: { where: Record<string, unknown>; context?: unknown }) {
            assertEngineUpdateDispatch(data, opts);
            const keys = Object.keys(data);
            const params: unknown[] = keys.map((k) => data[k]);
            const set = keys.map((k, i) => `"${k}" = $${i + 1}`).join(', ');
            await on(opts.context).query(`UPDATE "${table}" SET ${set} WHERE ${compileWhere(opts.where, params)}`, params);
            return { id: String(opts.where.id) };
        },
        async delete(table: string, opts: { where: Record<string, unknown>; context?: unknown }) {
            assertEngineDeleteDispatch(opts);
            const params: unknown[] = [];
            const result = await on(opts.context).query(`DELETE FROM "${table}" WHERE ${compileWhere(opts.where, params)}`, params);
            return { deleted: result.rowCount ?? 0 };
        },
        async transaction<T>(cb: (ctx: any, info: { owned: boolean }) => Promise<T>, base?: any): Promise<T> {
            const open = ambient.getStore();
            if (open) return cb({ ...(base ?? {}), transaction: open.client }, { owned: false });
            const client = await pool.connect();
            try {
                await client.query('BEGIN');
                const result = await ambient.run({ client }, () => cb({ ...(base ?? {}), transaction: client }, { owned: true }));
                await client.query('COMMIT');
                return result;
            } catch (e) {
                await client.query('ROLLBACK');
                throw e;
            } finally {
                client.release();
            }
        },
        getDriverForObject: (object: string) => (object.startsWith('sys_metadata') ? driver : undefined),
        txStore: { getStore: () => { const s = ambient.getStore(); return s ? { transaction: s.client } : undefined; } },
    };
    return engine;
}

/** A promise and the function that settles it. */
function gate(): { wait: Promise<void>; open: () => void } {
    let open!: () => void;
    const wait = new Promise<void>((resolve) => { open = resolve; });
    return { wait, open };
}

describe.skipIf(!PG_URL)('sys_metadata writers of one name, interleaved on a LIVE PostgreSQL (READ COMMITTED)', () => {
    let pool: pg.Pool;
    let admin: pg.Client;
    let repo: SysMetadataRepository;
    let engine: ReturnType<typeof makeLiveEngine>;
    let seq = 0;

    beforeAll(async () => {
        admin = new pg.Client({ connectionString: PG_URL });
        await admin.connect();
        await admin.query(`DROP SCHEMA IF EXISTS "${SCHEMA}" CASCADE`);
        await admin.query(`CREATE SCHEMA "${SCHEMA}"`);
        pool = new pg.Pool({ connectionString: PG_URL, max: 6, options: `-c search_path="${SCHEMA}"` });
        await pool.query(
            'CREATE TABLE sys_metadata (id TEXT PRIMARY KEY, type TEXT NOT NULL, name TEXT NOT NULL, package_id TEXT, '
                + 'bundle_member TEXT, metadata TEXT NOT NULL, checksum TEXT, state TEXT, version INTEGER, updated_at TEXT, '
                + 'updated_by TEXT, created_at TEXT, created_by TEXT, draft_changes TEXT)',
        );
        await pool.query(
            'CREATE TABLE sys_metadata_history (id TEXT PRIMARY KEY, type TEXT, name TEXT, version INTEGER, '
                + 'operation_type TEXT, metadata TEXT, checksum TEXT, previous_checksum TEXT, change_note TEXT, source TEXT, '
                + 'package_id TEXT, recorded_by TEXT, recorded_at TEXT, event_seq INTEGER)',
        );
        await pool.query('CREATE UNIQUE INDEX sys_metadata_history_event_seq ON sys_metadata_history (event_seq)');
        // The runtime's own per-lifecycle unique indexes: a draft beside its active row is legal.
        const built = await ensureMetadataOverlayIndexes((sql) => pool.query(sql), undefined, { client: 'pg' });
        expect(built.active.status).toBe('created');
        expect(built.draft.status).toBe('created');
    });

    afterAll(async () => {
        await pool?.end();
        if (!admin) return;
        await admin.query(`DROP SCHEMA IF EXISTS "${SCHEMA}" CASCADE`);
        await admin.end();
    });

    beforeEach(async () => {
        await pool.query('TRUNCATE sys_metadata, sys_metadata_history');
        engine = makeLiveEngine(pool);
        repo = new SysMetadataRepository({ engine: engine as unknown as SysMetadataEngine });
    });

    const freshName = () => `race_view_${++seq}_${randomUUID().slice(0, 8)}`;
    const refOf = (name: string) => ({ type: 'view', name, org: 'env' }) as MetaRef;
    const body = (name: string, label: string) => ({ name, label, type: 'grid', data: { provider: 'object', object: 'account' } });

    /**
     * One save as the door runs it: the put, asking the create's check inside
     * its transaction when `createOnly`. `holdAfterCheck` keeps the
     * transaction open after that check, before anything is written.
     */
    function save(name: string, opts: { mode: 'draft' | 'publish'; packageId: string; createOnly: boolean; label: string; holdAfterCheck?: Promise<void>; checked?: () => void }) {
        const ref = refOf(name);
        const item = body(name, opts.label);
        const refusalAt = opts.createOnly
            ? async (heads: CreateOnlyHeadReader) => {
                const taken = await createOnlyTaken(heads, ref, { packageId: opts.packageId, item }, { mode: opts.mode, member: undefined });
                opts.checked?.();
                if (opts.holdAfterCheck) await opts.holdAfterCheck;
                return taken;
            }
            : undefined;
        return repo.put(ref, item, {
            parentVersion: null,
            actor: null,
            state: opts.mode === 'draft' ? 'draft' : 'active',
            packageId: opts.packageId,
            ...(refusalAt ? { refusalAt } : {}),
        });
    }

    const rowsOf = async (name: string) => (await pool.query<{ state: string; package_id: string; metadata: string }>(
        'SELECT state, package_id, metadata FROM sys_metadata WHERE type = $1 AND name = $2 ORDER BY state, package_id', ['view', name],
    )).rows.map((r) => ({ state: r.state, package_id: r.package_id, label: JSON.parse(r.metadata).label as string }));

    /** True once a backend of this database waits on a lock, false when `settled` resolves first or 5 s pass. */
    async function blockedOnLock(settled: Promise<unknown>): Promise<boolean> {
        let done = false;
        void settled.then(() => { done = true; }, () => { done = true; });
        const deadline = Date.now() + 5_000;
        while (!done && Date.now() < deadline) {
            const { rows } = await admin.query(
                "SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'",
            );
            if (rows[0].n > 0) return true;
            await new Promise((r) => setTimeout(r, 20));
        }
        return false;
    }

    /** Settle without throwing: the value, or the error. */
    const outcome = <T>(p: Promise<T>) => p.then((value) => ({ ok: true as const, value }), (error: unknown) => ({ ok: false as const, error }));

    it("is pointed at a real PostgreSQL at READ COMMITTED, in this file's own schema", async () => {
        const { rows } = await pool.query("SELECT version() AS version, current_setting('transaction_isolation') AS iso, current_setting('search_path') AS sp");
        // eslint-disable-next-line no-console
        console.log(`[name-lock] live ${String(rows[0].version).split(',')[0]} isolation=${rows[0].iso} search_path=${rows[0].sp}`);
        expect(rows[0].version).toContain('PostgreSQL');
        expect(rows[0].iso).toBe('read committed');
        expect(rows[0].sp).toContain(SCHEMA);
    });

    for (const [first, second] of [['publish', 'draft'], ['draft', 'publish']] as const) {
        it(`two creates of one name, a ${first} held after its re-read and a ${second}: exactly one lands, the other is refused`, async () => {
            const name = freshName();
            const hold = gate();
            const checked = gate();
            const a = outcome(save(name, { mode: first, packageId: PKG_A, createOnly: true, label: 'A', holdAfterCheck: hold.wait, checked: checked.open }));
            await checked.wait;
            const b = outcome(save(name, { mode: second, packageId: PKG_A, createOnly: true, label: 'B' }));
            const bWaited = await blockedOnLock(b);
            hold.open();
            const [ra, rb] = await Promise.all([a, b]);

            // Before the lock: B committed while A was held (bWaited false), and
            // A's put then landed beside B's row: two rows, both "created".
            expect({ bWaited, rows: await rowsOf(name) }).toEqual({
                bWaited: true,
                rows: [{ state: first === 'publish' ? 'active' : 'draft', package_id: PKG_A, label: 'A' }],
            });
            expect(ra.ok).toBe(true);
            expect(rb.ok).toBe(false);
            const refused = (rb as { error: unknown }).error;
            expect(refused).toBeInstanceOf(CreateOnlyTaken);
            expect((refused as CreateOnlyTaken).holder).toMatchObject({
                lifecycle: first === 'publish' ? 'active' : 'draft',
                packageId: PKG_A,
            });
        });
    }

    it('a plain draft save of the name waits for the held create, then lands beside it (the legal first draft over published)', async () => {
        const name = freshName();
        const hold = gate();
        const checked = gate();
        const a = outcome(save(name, { mode: 'publish', packageId: PKG_A, createOnly: true, label: 'A', holdAfterCheck: hold.wait, checked: checked.open }));
        await checked.wait;
        const b = outcome(save(name, { mode: 'draft', packageId: PKG_A, createOnly: false, label: 'B' }));
        const bWaited = await blockedOnLock(b);
        // Nothing of B is committed while A holds the name.
        const whileHeld = await rowsOf(name);
        hold.open();
        const [ra, rb] = await Promise.all([a, b]);

        expect({ bWaited, whileHeld }).toEqual({ bWaited: true, whileHeld: [] });
        expect(ra.ok && rb.ok).toBe(true);
        expect(await rowsOf(name)).toEqual([
            { state: 'active', package_id: PKG_A, label: 'A' },
            { state: 'draft', package_id: PKG_A, label: 'B' },
        ]);
    });

    it('a create of the same name in another package still saves (ADR-0150 D2/D9)', async () => {
        const name = freshName();
        const hold = gate();
        const checked = gate();
        const a = outcome(save(name, { mode: 'publish', packageId: PKG_A, createOnly: true, label: 'A', holdAfterCheck: hold.wait, checked: checked.open }));
        await checked.wait;
        const b = outcome(save(name, { mode: 'draft', packageId: PKG_B, createOnly: true, label: 'B' }));
        await blockedOnLock(b);
        hold.open();
        const [ra, rb] = await Promise.all([a, b]);

        expect(ra.ok && rb.ok).toBe(true);
        expect(await rowsOf(name)).toEqual([
            { state: 'active', package_id: PKG_A, label: 'A' },
            { state: 'draft', package_id: PKG_B, label: 'B' },
        ]);
    });

    /**
     * [#40196] Two package publishes sharing two names, each promoting them in
     * the opposite order inside its one transaction, as `publishPackageDrafts`
     * does: the batch's names locked first (`repo.lockNames`), then one
     * promotion per draft in the order the drafts were listed.
     */
    function publish(packageId: string, names: readonly string[], afterFirst?: { reached: () => void; hold: Promise<void> }) {
        return engine.transaction(async () => {
            await repo.lockNames(names.map((name) => ({ type: 'view', name })));
            let first = true;
            for (const name of names) {
                await repo.promoteDraft(refOf(name), { actor: null, packageId });
                if (first && afterFirst) {
                    first = false;
                    afterFirst.reached();
                    await afterFirst.hold;
                }
            }
        });
    }

    it('two multi-name publishes sharing two names in opposite orders both land: the second waits, no 40P01', async () => {
        const x = freshName();
        const y = freshName();
        for (const packageId of [PKG_A, PKG_B]) {
            for (const name of [x, y]) {
                await repo.put(refOf(name), body(name, packageId), { parentVersion: null, actor: null, state: 'draft', packageId });
            }
        }
        const hold = gate();
        const reached = gate();
        // A promotes x and is held there; B, the other package, promotes y then x.
        const a = outcome(publish(PKG_A, [x, y], { reached: reached.open, hold: hold.wait }));
        await reached.wait;
        const b = outcome(publish(PKG_B, [y, x]));
        const bWaited = await blockedOnLock(b);
        hold.open();
        const [ra, rb] = await Promise.all([a, b]);

        const failure = (r: typeof ra) => (r.ok ? null : String((r.error as { code?: string }).code ?? r.error));
        // Before the batch lock: B promoted y, then waited on A's x; A, released,
        // waited on B's y, and PostgreSQL aborted one of them with 40P01.
        expect({ bWaited, a: failure(ra), b: failure(rb) }).toEqual({ bWaited: true, a: null, b: null });
        const active = await pool.query<{ name: string; package_id: string }>(
            "SELECT name, package_id FROM sys_metadata WHERE state = 'active' AND name IN ($1, $2) ORDER BY name, package_id", [x, y],
        );
        expect(active.rows).toEqual([
            { name: x, package_id: PKG_A }, { name: x, package_id: PKG_B },
            { name: y, package_id: PKG_A }, { name: y, package_id: PKG_B },
        ].sort((p, q) => (p.name === q.name ? p.package_id.localeCompare(q.package_id) : p.name.localeCompare(q.name))));
    });
});
