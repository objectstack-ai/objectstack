// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A consumed pause is put back at most once.
 *
 * ## The defect
 *
 * A run that stranded keeps the pause it consumed as a snapshot on its history
 * row (`run_<runId>`, status `failed`). A restore re-armed the pause from it and
 * left the snapshot there until the run's next terminal write replaced the row.
 * That write is not awaited, and it can fail. So a later restore could still
 * find the snapshot and re-arm a run that had gone on since.
 *
 * ## The rule pinned here
 *
 * The restore that puts the pause back takes the snapshot off the row
 * (./suspension-park-if-absent.ts), and only off the very record it read. A
 * restore that does not get it refuses and leaves no pause of its own behind.
 *
 * ## Where it is measured
 *
 * Several engines over one store: the in-memory one, and
 * `ObjectStoreSuspendedRunStore` over a real `ObjectQL` and `SqlDriver`, each
 * engine with a connection of its own to one SQLite file or one PostgreSQL
 * schema. The PostgreSQL cell needs `OS_TEST_POSTGRES_URL`; without it the cell
 * is a named skip, which `OS_EXPECT_LIVE_DIALECT_MATRIX=1` makes a failure. It
 * owns one schema, named from this file's path as
 * `pull-live-dialects.integration.test.ts` names its own.
 */

import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { defineActionDescriptor } from '@objectstack/spec/automation';
import type { AutomationContext } from '@objectstack/spec/contracts';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { registerSubflowNode } from './builtin/subflow-node.js';
import { AutomationEngine, type RunRecord, type SuspendedRunStore } from './engine.js';
import { InMemorySuspendedRunStore, ObjectStoreSuspendedRunStore, type SuspendedRunStoreEngine } from './suspended-run-store.js';
import { SysAutomationRun } from './sys-automation-run.object.js';

const TABLE = 'sys_automation_run';
const SYSTEM = { isSystem: true };
const EXPECT_LIVE = process.env.OS_EXPECT_LIVE_DIALECT_MATRIX === '1';
const PG_URL = process.env.OS_TEST_POSTGRES_URL;
/** `tenantId`: the durable row is refused without an organization. */
const CTX = { event: 'test', tenantId: 'org_1', record: { id: 'rec_1' } } as unknown as AutomationContext;

type Rec = Record<string, unknown>;
type Members<T> = { [K in keyof T]?: (inner: T) => T[K] };

/** `inner` with some members replaced; a member replaced by `undefined` reads as one it does not have. */
function over<T extends object>(inner: T, members: Members<T> | undefined): T {
    if (!members) return inner;
    const replaced = new Map(Object.entries(members).map(([k, make]) => [k, (make as (i: T) => unknown)(inner)]));
    return new Proxy(inner, {
        get(target, prop) {
            if (replaced.has(prop as string)) return replaced.get(prop as string);
            const value = Reflect.get(target, prop, target);
            return typeof value === 'function' ? value.bind(target) : value;
        },
        has: (target, prop) => (replaced.has(prop as string) ? replaced.get(prop as string) !== undefined : prop in target),
    });
}

const tick = (ms = 5) => new Promise((r) => setTimeout(r, ms));

function latch(): { open: () => void; opened: Promise<void> } {
    let open!: () => void;
    const opened = new Promise<void>((r) => { open = r; });
    return { open, opened };
}

const node = (id: string, type: string, more: Rec = {}) => ({ id, type, label: id, ...more });
const line = (name: string, ...nodes: Array<ReturnType<typeof node>>) => ({
    name, label: name, type: 'autolaunched', nodes,
    edges: nodes.slice(1).map((n, i) => ({ id: `e${i}`, source: nodes[i].id, target: n.id })),
});
/** start → pause (suspends) → after (throws while told to) → end; and a flow that calls it. */
const FLOWS = [
    line('strand_flow', node('start', 'start'), node('pause', 'pause_here'), node('after', 'after_pause'), node('end', 'end')),
    line('parent_flow', node('start', 'start'), node('call', 'subflow', { config: { flowName: 'strand_flow' } }), node('end', 'end')),
];

interface Replica {
    engine: AutomationEngine;
    /** The store this engine writes to, as it is: without the members a case replaced. */
    store: SuspendedRunStore;
    ql?: SuspendedRunStoreEngine;
    warnings: string[];
    throws: boolean;
    /** How often the node after the pause ran to its end here. */
    done: number;
}
interface Wiring {
    store?: Members<SuspendedRunStore & Rec>;
    ql?: Members<SuspendedRunStoreEngine>;
}
interface Database {
    replica(wiring?: Wiring): Promise<Replica>;
}

const cleanups: Array<() => unknown> = [];
afterEach(async () => {
    for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

function engineOver(store: SuspendedRunStore, wiring: Wiring | undefined, warnings: string[], ql?: SuspendedRunStoreEngine): Replica {
    const logger: Rec = { info() {}, error() {}, debug() {}, warn(m: string) { warnings.push(m); }, child() { return logger; } };
    const engine = new AutomationEngine(logger as never, over(store as SuspendedRunStore & Rec, wiring?.store));
    const on: Replica = { engine, store, ql, warnings, throws: true, done: 0 };
    registerSubflowNode(engine, { logger, getService() { throw new Error('none'); } } as never);
    engine.registerNodeExecutor({
        type: 'pause_here',
        descriptor: defineActionDescriptor({
            type: 'pause_here', version: '1.0.0', name: 'pause_here', supportsPause: true, resumeAuthority: 'any',
        }),
        async execute() { return { success: true, suspend: true, correlation: 'approval:req_1' }; },
    } as never);
    engine.registerNodeExecutor({
        type: 'after_pause',
        descriptor: defineActionDescriptor({ type: 'after_pause', version: '1.0.0', name: 'after_pause' }),
        async execute() {
            if (on.throws) throw new Error('downstream node blew up');
            on.done++;
            return { success: true };
        },
    } as never);
    for (const flow of FLOWS) engine.registerFlow(flow.name, flow as never);
    return on;
}

/** One engine over one connection of its own to the tables `connect` opens. */
async function sqlReplica(connect: () => SqlDriver, wiring: Wiring | undefined, prepare?: (driver: SqlDriver) => Promise<unknown>): Promise<Replica> {
    const driver = connect();
    // The prune after a terminal write is not awaited by the run either.
    cleanups.push(async () => { await tick(20); await driver.disconnect(); });
    const silent: Rec = { info() {}, error() {}, debug() {}, warn() {}, child() { return silent; } };
    const ql = new ObjectQL({ logger: silent } as never);
    ql.registerDriver(driver, true);
    await ql.init();
    ql.registry.registerObject(SysAutomationRun as never);
    await ql.syncSchemas();
    await prepare?.(driver);
    const seam = over(ql as unknown as SuspendedRunStoreEngine, wiring?.ql);
    const warnings: string[] = [];
    const logger = { info() {}, warn(m: string) { warnings.push(m); }, error() {} };
    return engineOver(new ObjectStoreSuspendedRunStore(seam, logger as never), wiring, warnings, ql as never);
}

function inMemory(): Database {
    const shared = new InMemorySuspendedRunStore();
    return { replica: async (wiring) => engineOver(shared, wiring, []) };
}

function sqliteFile(): Database {
    const dir = mkdtempSync(join(tmpdir(), 'os-put-back-once-'));
    cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
    const connection = { filename: join(dir, 'data.db') };
    return {
        replica: (wiring) => sqlReplica(
            () => new SqlDriver({ client: 'better-sqlite3', connection, useNullAsDefault: true }), wiring,
            // better-sqlite3 waits for a lock on the thread it was called on, and here
            // the engine that holds the lock runs on that same thread.
            (driver) => driver.execute('PRAGMA busy_timeout = 20'),
        ),
    };
}

async function postgresSchema(): Promise<Database> {
    const testPath = expect.getState().testPath?.replace(/\\/g, '/');
    const at = testPath?.lastIndexOf('/packages/') ?? -1;
    if (!testPath || at < 0) throw new Error('vitest reported no path under packages/, so this file has no schema of its own');
    const schema = `os_lv_put_back_${createHash('sha256').update(testPath.slice(at + 1)).digest('hex').slice(0, 12)}`;
    const reset = async (...statements: string[]) => {
        const boot = new SqlDriver({ client: 'pg', connection: PG_URL } as never);
        try { for (const sql of statements) await boot.execute(sql); } finally { await boot.disconnect(); }
    };
    await reset(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`, `CREATE SCHEMA "${schema}"`);
    cleanups.push(() => reset(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`));
    return {
        replica: (wiring) => sqlReplica(
            () => new SqlDriver({ client: 'pg', connection: PG_URL, searchPath: [schema] } as never), wiring,
        ),
    };
}

interface Cell { label: string; open: () => Database | Promise<Database>; sql: boolean; live?: boolean }
const CELLS: readonly Cell[] = [
    { label: 'the in-memory store', open: inMemory, sql: false },
    { label: 'ObjectQL on sqlite', open: sqliteFile, sql: true },
    { label: 'ObjectQL on live postgres', open: postgresSchema, sql: true, live: true },
];
const RUN = CELLS.filter((cell) => !cell.live || PG_URL);
const LIMIT = { timeout: 60_000 };

describe.runIf(!PG_URL)('a consumed pause on live postgres', () => {
    it.skipIf(!EXPECT_LIVE)('is measured where the live matrix is expected', () => {
        expect.fail('OS_EXPECT_LIVE_DIALECT_MATRIX=1 and no OS_TEST_POSTGRES_URL');
    });
});

/** Terminal rows are written unawaited, and another engine reads only the row. */
async function rowReads(on: Replica, runId: string, holds: (row: RunRecord) => boolean): Promise<RunRecord> {
    for (let i = 0; i < 400; i++) {
        const row = await on.store.loadTerminal!(runId);
        if (row && holds(row)) return row;
        await tick();
    }
    throw new Error(`the history row of '${runId}' never read as expected`);
}
const stranded = (row: RunRecord) => row.status === 'failed' && row.consumedSuspension !== undefined;
const completed = (row: RunRecord) => row.status === 'completed';

/** Pause a run on `on` and resume it into the throwing node: its history row holds the consumed pause. */
async function strand(on: Replica, flow = 'strand_flow'): Promise<string> {
    const started = await on.engine.execute(flow, CTX);
    expect(started.status).toBe('paused');
    on.throws = true;
    expect((await on.engine.resume(started.runId!)).success).toBe(false);
    return started.runId!;
}

/** Restore the run on `on` and resume it to its end. */
async function goOn(on: Replica, runId: string): Promise<void> {
    expect(await on.engine.restoreConsumedSuspension(runId)).toMatchObject({ restored: true });
    on.throws = false;
    expect((await on.engine.resume(runId)).success).toBe(true);
}

const pausesOf = async (on: Replica, runId: string) => (await on.store.list()).filter((run) => run.runId === runId).length;

/** Terminal writes of status `status` fail or wait, whatever the store. */
const terminalWrite = (status: string, act: () => Promise<void>): Wiring => ({
    store: {
        recordTerminal: (inner) => async (record: RunRecord) => {
            if (record.status === status) await act();
            return inner.recordTerminal!(record);
        },
    },
});
const lostWrite = terminalWrite('completed', async () => { throw new Error('history write failed'); });

/** An engine whose restore has READ the history row and is held before it writes: the first read is the chain walk's. */
function heldAfterRead(): { wiring: Wiring; read: Promise<void>; go: () => void } {
    const gate = latch();
    const read = latch();
    let reads = 0;
    return {
        read: read.opened,
        go: gate.open,
        wiring: {
            store: {
                loadTerminal: (inner) => async (runId: string) => {
                    const row = await inner.loadTerminal!(runId);
                    if (++reads === 2) { read.open(); await gate.opened; }
                    return row;
                },
            },
        },
    };
}

describe.each(RUN)('a consumed pause is put back at most once, over $label', LIMIT, ({ open, live }) => {
    it('the completed row is still being written: a second restore refuses, in every process', async () => {
        const db = await open();
        const write = latch();
        const a = await db.replica();
        const b = await db.replica(terminalWrite('completed', () => write.opened));
        const c = await db.replica();
        const runId = await strand(a);
        await rowReads(c, runId, stranded);

        await goOn(b, runId);

        // `a` stranded the run and holds a copy of the pause; `c` knows the stored row only.
        for (const other of [a, c]) {
            const second = await other.engine.restoreConsumedSuspension(runId);
            expect(second).toMatchObject({ restored: false, refusal: 'NO_CONSUMED_SUSPENSION' });
            expect(await other.engine.inspectConsumedSuspension(runId)).toMatchObject({ repairable: false });
        }
        expect((await b.engine.restoreConsumedSuspension(runId)).refusal).toBe('RUN_COMPLETED');
        expect(await pausesOf(c, runId)).toBe(0);

        write.open();
        await rowReads(c, runId, completed);
        expect((await c.engine.restoreConsumedSuspension(runId)).refusal).toBe('RUN_COMPLETED');
    });

    it('the completed row was never written: a second restore refuses', async () => {
        const db = await open();
        const a = await db.replica();
        const b = await db.replica(lostWrite);
        const runId = await strand(a);
        const strandRow = await rowReads(b, runId, stranded);

        await goOn(b, runId);

        for (const other of [a, await db.replica()]) {
            const second = await other.engine.restoreConsumedSuspension(runId);
            expect(second).toMatchObject({ restored: false, refusal: 'NO_CONSUMED_SUSPENSION' });
        }
        expect(await pausesOf(a, runId)).toBe(0);
        // The row still says what happened to the run: it failed, with that error, then.
        const { consumedSuspension: _taken, ...rest } = strandRow;
        expect(await a.store.loadTerminal!(runId)).toEqual(rest);
    });

    it('the row was read before the run went on, and the run has ended: refused, and no pause is left', async () => {
        const db = await open();
        const held = heldAfterRead();
        const a = await db.replica();
        const b = await db.replica();
        const c = await db.replica(held.wiring);
        const runId = await strand(a);
        await rowReads(b, runId, stranded);

        const late = c.engine.restoreConsumedSuspension(runId);
        await held.read;
        await goOn(b, runId);
        await rowReads(b, runId, completed);
        held.go();

        expect(await late).toMatchObject({ restored: false, refusal: 'RUN_COMPLETED' });
        expect(await pausesOf(b, runId)).toBe(0);
        expect(c.engine.listSuspendedRuns()).toEqual([]);
    });

    it('the row was read before the run went on, and its completed row is lost: refused, and no pause is left', async () => {
        const db = await open();
        const held = heldAfterRead();
        const a = await db.replica();
        const b = await db.replica(lostWrite);
        const c = await db.replica(held.wiring);
        const runId = await strand(a);
        await rowReads(b, runId, stranded);

        const late = c.engine.restoreConsumedSuspension(runId);
        await held.read;
        await goOn(b, runId);
        held.go();

        expect(await late).toMatchObject({ restored: false, refusal: 'NO_CONSUMED_SUSPENSION' });
        expect(await pausesOf(b, runId)).toBe(0);
    });

    it('the run stranded again between the read and the park: refused, and the new snapshot stays for the next restore', async () => {
        const db = await open();
        const held = heldAfterRead();
        const a = await db.replica();
        const b = await db.replica();
        const c = await db.replica(held.wiring);
        const runId = await strand(a);
        const first = await rowReads(b, runId, stranded);

        const late = c.engine.restoreConsumedSuspension(runId);
        await held.read;
        expect((await b.engine.restoreConsumedSuspension(runId)).restored).toBe(true);
        await tick();
        // Same node, same error: another record all the same.
        expect((await b.engine.resume(runId)).success).toBe(false);
        const second = await rowReads(b, runId, (row) => stranded(row) && row.finishedAt !== first.finishedAt);
        expect([second.nodeId, second.error]).toEqual([first.nodeId, first.error]);
        held.go();

        expect(await late).toMatchObject({ restored: false, refusal: 'NO_CONSUMED_SUSPENSION' });
        expect(await pausesOf(b, runId)).toBe(0);
        expect((await b.store.loadTerminal!(runId))?.consumedSuspension).toEqual(second.consumedSuspension);

        await goOn(c, runId);
        await rowReads(b, runId, completed);
        expect([a.done, b.done, c.done]).toEqual([0, 0, 1]);
    });

    it('restored from the copy of the process that stranded it: the stored snapshot is used up too', async () => {
        const db = await open();
        const a = await db.replica(lostWrite);
        const b = await db.replica();
        const runId = await strand(a);
        await rowReads(b, runId, stranded);
        expect(await a.engine.inspectConsumedSuspension(runId)).toMatchObject({ repairable: true, witness: 'journal' });

        await goOn(a, runId);

        expect(await b.engine.restoreConsumedSuspension(runId)).toMatchObject({ restored: false, refusal: 'NO_CONSUMED_SUSPENSION' });
        expect(await pausesOf(b, runId)).toBe(0);
    });

    it('restored while the stranded row is still being written: the row does not offer the pause afterwards', async () => {
        const db = await open();
        const write = latch();
        const a = await db.replica({
            store: {
                recordTerminal: (inner) => async (record: RunRecord) => {
                    if (record.status === 'completed') throw new Error('history write failed');
                    await write.opened;
                    return inner.recordTerminal!(record);
                },
            },
        });
        const b = await db.replica();
        const runId = await strand(a);

        setTimeout(write.open, 30);
        await goOn(a, runId);

        const row = await rowReads(b, runId, (r) => r.status === 'failed');
        expect(row.consumedSuspension).toBeUndefined();
        expect((await b.engine.restoreConsumedSuspension(runId)).refusal).toBe('NO_CONSUMED_SUSPENSION');
        expect(await pausesOf(b, runId)).toBe(0);
    });

    it('the stranded row was never written: the copy of that process still restores, once', async () => {
        const db = await open();
        const a = await db.replica(terminalWrite('failed', async () => { throw new Error('history write failed'); }));
        const runId = await strand(a);

        expect((await a.engine.restoreConsumedSuspension(runId)).restored).toBe(true);
        expect((await a.engine.restoreConsumedSuspension(runId)).refusal).toBe('RUN_SUSPENDED');
        a.throws = false;
        expect((await a.engine.resume(runId)).success).toBe(true);
        expect((await a.engine.restoreConsumedSuspension(runId)).refusal).toBe('RUN_COMPLETED');
    });

    it('the stranded row was written and its write answered an error: another process\'s restore is still the only one', async () => {
        const db = await open();
        const a = await db.replica({
            store: {
                recordTerminal: (inner) => async (record: RunRecord) => {
                    await inner.recordTerminal!(record);
                    throw new Error('the connection went away on the way back');
                },
            },
        });
        const b = await db.replica(lostWrite);
        const runId = await strand(a);
        await rowReads(b, runId, stranded);
        await tick();

        await goOn(b, runId);

        expect((await a.engine.restoreConsumedSuspension(runId)).refusal).toBe('NO_CONSUMED_SUSPENSION');
        expect(await pausesOf(a, runId)).toBe(0);
    });

    it('a nested chain restored twice at the same moment is parked once per member, and once only', async () => {
        const db = await open();
        const a = await db.replica();
        const b = await db.replica(lostWrite);
        const c = await db.replica();
        const started = await a.engine.execute('parent_flow', CTX);
        const parent = started.runId!;
        const child = a.engine.listSuspendedRuns().find((run) => run.runId !== parent)!.runId;
        expect((await a.engine.resume(child)).success).toBe(false);
        await rowReads(b, child, stranded);
        await rowReads(b, parent, stranded);

        const both = await Promise.all([
            b.engine.restoreConsumedSuspension(child),
            c.engine.restoreConsumedSuspension(child),
        ]);
        expect(both.some((r) => r.restored)).toBe(true);
        expect([await pausesOf(a, child), await pausesOf(a, parent)]).toEqual([1, 1]);
        for (const member of [child, parent]) {
            expect((await a.store.loadTerminal!(member))?.consumedSuspension).toBeUndefined();
        }

        b.throws = false;
        expect((await b.engine.resume(child)).success).toBe(true);
        expect([await pausesOf(a, child), await pausesOf(a, parent)]).toEqual([0, 0]);
        for (const from of [child, parent]) {
            expect(await c.engine.restoreConsumedSuspension(from)).toMatchObject({ restored: false, refusal: 'NO_CONSUMED_SUSPENSION' });
        }
        expect([await pausesOf(a, child), await pausesOf(a, parent)]).toEqual([0, 0]);
        expect(b.done).toBe(1);
    });

    it('restores that keep arriving while the run goes on: the node after the pause ends once, every time', async () => {
        const db = await open();
        const a = await db.replica();
        const b = await db.replica();
        const c = await db.replica();
        const rounds = live ? 40 : 10;
        for (let i = 0; i < rounds; i++) {
            const runId = await strand(a);
            await rowReads(b, runId, stranded);
            let over = false;
            const again = (async () => {
                const restored: string[] = [];
                while (!over) {
                    if ((await c.engine.restoreConsumedSuspension(runId)).restored) restored.push(runId);
                    await tick(0);
                }
                return restored;
            })();
            const byB = await b.engine.restoreConsumedSuspension(runId);
            b.throws = false;
            const resumed = await b.engine.resume(runId);
            over = true;
            const byC = await again;
            // One of them put it back, and the resume ran the run it found parked.
            expect(byC.length + (byB.restored ? 1 : 0)).toBe(1);
            if (!resumed.success) expect((await b.engine.resume(runId)).success).toBe(true);
            await rowReads(b, runId, completed);
            expect(await pausesOf(b, runId)).toBe(0);
            expect(b.done).toBe(i + 1);
        }
    });

    it('a store that cannot take the snapshot restores as before', async () => {
        const db = await open();
        const without: Wiring = { store: { takeConsumed: () => undefined } };
        const a = await db.replica(without);
        const b = await db.replica(without);
        const runId = await strand(a);
        await rowReads(b, runId, stranded);

        expect((await b.engine.restoreConsumedSuspension(runId)).restored).toBe(true);
        expect((await a.engine.restoreConsumedSuspension(runId)).refusal).toBe('RUN_SUSPENDED');
        expect(await pausesOf(a, runId)).toBe(1);
        expect((await a.store.loadTerminal!(runId))?.consumedSuspension).toBeDefined();
    });
});

describe.each(RUN.filter((cell) => cell.sql))('taking the snapshot off its row, over $label', LIMIT, ({ open }) => {
    const rowOf = async (on: Replica, id: string): Promise<Rec | undefined> =>
        (await on.ql!.find(TABLE, { where: { id }, limit: 1, context: SYSTEM }) as Rec[])[0];
    const isTake = (opts: any) => opts?.where?.id?.startsWith?.('run_') === true;

    it('clears the columns of the snapshot and no others', async () => {
        const db = await open();
        const a = await db.replica();
        const runId = await strand(a);
        await rowReads(a, runId, stranded);
        const before = (await rowOf(a, `run_${runId}`))!;
        expect((await a.engine.restoreConsumedSuspension(runId)).restored).toBe(true);
        const after = (await rowOf(a, `run_${runId}`))!;
        const changed = Object.keys(before).filter((key) => JSON.stringify(before[key]) !== JSON.stringify(after[key]));
        const snapshot = ['active_ms', 'context_json', 'correlation', 'flow_checksum', 'node_type', 'screen_json', 'variables_json'];
        expect(changed.filter((key) => !snapshot.includes(key) && key !== 'updated_at')).toEqual([]);
        expect(snapshot.map((key) => after[key] ?? null)).toEqual(snapshot.map(() => null));
        expect(before.variables_json).not.toBeNull();
    });

    it('takes the notice that a snapshot was too large to store, as it takes a snapshot', async () => {
        const db = await open();
        const a = await db.replica(lostWrite);
        const b = await db.replica();
        const started = await a.engine.execute('strand_flow', { ...CTX, payload: 'x'.repeat(300 * 1024) } as never);
        const runId = started.runId!;
        expect((await a.engine.resume(runId)).success).toBe(false);
        await rowReads(b, runId, (row) => row.consumedSuspensionDropped !== undefined);

        await goOn(a, runId);

        // Nothing sends an operator to the process that stranded the run any more.
        expect((await b.store.loadTerminal!(runId))?.consumedSuspensionDropped).toBeUndefined();
        expect((await b.engine.restoreConsumedSuspension(runId)).reason).not.toMatch(/budget/);
        expect((await a.engine.restoreConsumedSuspension(runId)).restored).toBe(false);
    });

    it.each([
        ['the pause cannot be written', 'insert'],
        ['the snapshot cannot be cleared', 'update'],
    ] as const)('%s: refused, nothing is changed, and the restore can be issued again', async (_case, member) => {
        const db = await open();
        const a = await db.replica();
        const runId = await strand(a);
        await rowReads(a, runId, stranded);
        let fails = true;
        const failing = (inner: SuspendedRunStoreEngine) => async (object: string, data: any, opts?: any) => {
            if (fails && (member === 'insert' ? data.id === runId : isTake(opts))) throw new Error('the store went away');
            return (inner[member] as (...args: unknown[]) => Promise<unknown>)(object, data, opts);
        };
        const b = await db.replica({ ql: { [member]: failing } });

        expect(await b.engine.restoreConsumedSuspension(runId)).toMatchObject({ restored: false, refusal: 'STORE_UNAVAILABLE' });
        expect(await b.engine.hasSuspendedRun(runId)).toBe(false);
        expect(b.engine.listSuspendedRuns()).toEqual([]);
        expect(await rowOf(a, runId)).toBeUndefined();
        expect((await a.store.loadTerminal!(runId))?.consumedSuspension).toBeDefined();

        fails = false;
        await goOn(b, runId);
        expect(b.done).toBe(1);
    });

    it('the clearing landed and answered an error: restored, once', async () => {
        const db = await open();
        const a = await db.replica();
        const runId = await strand(a);
        await rowReads(a, runId, stranded);
        const b = await db.replica({
            ql: {
                update: (inner) => async (object, data, opts?: any) => {
                    const affected = await inner.update(object, data, opts);
                    if (isTake(opts)) throw new Error('the connection went away on the way back');
                    return affected;
                },
            },
        });
        expect((await b.engine.restoreConsumedSuspension(runId)).restored).toBe(true);
        expect(await pausesOf(a, runId)).toBe(1);
        expect((await a.store.loadTerminal!(runId))?.consumedSuspension).toBeUndefined();
    });

    it('the transaction committed and answered an error: the run is parked, and the answer says so', async () => {
        const db = await open();
        const a = await db.replica();
        const runId = await strand(a);
        await rowReads(a, runId, stranded);
        const b = await db.replica({
            ql: {
                transaction: (inner) => async (body, base) => {
                    await inner.transaction!(body, base);
                    throw new Error('the connection went away on the way back');
                },
            },
        });
        expect((await b.engine.restoreConsumedSuspension(runId)).refusal).toBe('RUN_SUSPENDED');
        expect(await pausesOf(a, runId)).toBe(1);
        expect((await a.store.loadTerminal!(runId))?.consumedSuspension).toBeUndefined();
        b.throws = false;
        expect((await b.engine.resume(runId)).success).toBe(true);
    });

    it('a lock conflict is tried again', async () => {
        const db = await open();
        const a = await db.replica();
        const runId = await strand(a);
        await rowReads(a, runId, stranded);
        let conflicts = 2;
        const b = await db.replica({
            ql: {
                update: (inner) => async (object, data, opts?: any) => {
                    if (isTake(opts) && conflicts-- > 0) throw Object.assign(new Error('stopped'), { code: 'LOCK_CONFLICT', status: 409 });
                    return inner.update(object, data, opts);
                },
            },
        });
        await goOn(b, runId);
        expect(conflicts).toBeLessThan(0);
    });

    it.each(['has ended', 'has stranded again'])(
        'without transactions, once the run %s: the restore that did not get the snapshot removes its own pause again',
        async (since) => {
            const db = await open();
            const a = await db.replica();
            const runId = await strand(a);
            const first = await rowReads(a, runId, stranded);
            const b = await db.replica(lostWrite);
            const inserted: unknown[] = [];
            const c = await db.replica({
                ql: {
                    transaction: () => undefined,
                    // The run goes on elsewhere after this engine has read the row and before it writes.
                    insert: (inner) => async (object, data: any, opts) => {
                        if (data.id !== runId) return inner.insert(object, data, opts);
                        if (since === 'has ended') {
                            await goOn(b, runId);
                        } else {
                            expect((await b.engine.restoreConsumedSuspension(runId)).restored).toBe(true);
                            await tick();
                            expect((await b.engine.resume(runId)).success).toBe(false);
                            await rowReads(b, runId, (row) => stranded(row) && row.finishedAt !== first.finishedAt);
                        }
                        inserted.push(data.id);
                        return inner.insert(object, data, opts);
                    },
                },
            });
            expect((await c.engine.restoreConsumedSuspension(runId)).refusal).toBe('NO_CONSUMED_SUSPENSION');
            expect(inserted).toEqual([runId]);
            expect(await pausesOf(a, runId)).toBe(0);
            expect((await a.store.loadTerminal!(runId))?.consumedSuspension !== undefined).toBe(since === 'has stranded again');
        },
    );

    it('an engine that does not count a multi-row update restores as before, and that is said once', async () => {
        const db = await open();
        const a = await db.replica();
        const b = await db.replica({
            ql: {
                update: (inner) => async (object, data, opts?: any) => {
                    const answer = await inner.update(object, data, opts);
                    return opts?.multi ? undefined : answer;
                },
            },
        });
        for (let i = 0; i < 2; i++) {
            const runId = await strand(a);
            await rowReads(a, runId, stranded);
            expect((await b.engine.restoreConsumedSuspension(runId)).restored).toBe(true);
            expect(await pausesOf(a, runId)).toBe(1);
            expect((await a.store.loadTerminal!(runId))?.consumedSuspension).toBeDefined();
        }
        expect(b.warnings.filter((m) => m.includes('cannot take the consumed suspension'))).toHaveLength(1);
    });

    it('a row removed by retention cannot say whether the pause was used: the copy of another process does not restore', async () => {
        const db = await open();
        const a = await db.replica();
        const b = await db.replica();
        const runId = await strand(a);
        await rowReads(a, runId, stranded);
        await goOn(b, runId);
        await rowReads(a, runId, completed);
        await b.ql!.delete!(TABLE, { where: { id: `run_${runId}` }, context: SYSTEM } as never);

        expect((await a.engine.restoreConsumedSuspension(runId)).refusal).toBe('NO_CONSUMED_SUSPENSION');
        expect(await pausesOf(a, runId)).toBe(0);
    });
});
