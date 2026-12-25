// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * One run restored twice at the same moment is restored once, in one process
 * or in several. The other restore changes nothing and says so.
 *
 * ## The defect
 *
 * `restoreOneConsumedSuspension` guarded a second restore with `restoring`, a
 * set in one engine, and with a strict read of the live pause. Two engines over
 * one database each pass both: each reads "not parked", each re-arms the pause
 * through the plain upsert, and both answer `restored: true` and both write the
 * operator's restore trace. Measured on `origin/main` with the first case below
 * before the fix: two `restored: true`, one stored pause.
 *
 * ## The remedy pinned here
 *
 * The re-arm is a write that parks the pause only if none is stored for the run
 * (./suspension-park-if-absent.ts): the table's primary key decides between the
 * two, and the loser answers `RUN_SUSPENDED`, the refusal this verb already
 * gives for a run that is resumable, and leaves nothing written. That the pause
 * is taken off the run's history row in the same decision is pinned in
 * consumed-suspension-put-back-once.integration.test.ts.
 *
 * ## Two engines, one database file
 *
 * Each "process" is its own `ObjectKernel` with its own `ObjectQL` and its own
 * `SqlDriver` connection to ONE better-sqlite3 file, so the only thing the two
 * share is the database. ⛔ better-sqlite3 only: postgres, mysql, mongodb and
 * turso are not measured by this file.
 */

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, it, expect, afterEach } from 'vitest';
import { defineActionDescriptor } from '@objectstack/spec/automation';
import type { AutomationContext } from '@objectstack/spec/contracts';
import { ObjectKernel } from '@objectstack/core';
import { ObjectQLPlugin, type ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';

import { AutomationEngine, type RunRecord, type SuspendedRun, type SuspendedRunStore } from './engine.js';
import { AutomationServicePlugin } from './plugin.js';
import { InMemorySuspendedRunStore, ObjectStoreSuspendedRunStore, type SuspendedRunStoreEngine } from './suspended-run-store.js';

const TABLE = 'sys_automation_run';
const SYSTEM = { isSystem: true };

/** The engine's flow slot module, read for the one member no public door moves (as engine.test.ts reads it). */
function slotsOf(engine: AutomationEngine): { moveFlowRecords(moved: Array<{ from: string; to: string }>): void } {
    return (engine as unknown as { slots: { moveFlowRecords(moved: Array<{ from: string; to: string }>): void } }).slots;
}

/** A logger that keeps the operator's restore trace, the one line a restore writes once. */
function traceLogger(restores: string[]): never {
    const l: Record<string, unknown> = {
        info() {}, error() {}, debug() {},
        warn(message: string) { if (message.includes('an operator RESTORED')) restores.push(message); },
        child() { return l; },
    };
    return l as never;
}

/** start → pause (suspends) → after (throws while `throws`) → end. */
const FLOW = {
    name: 'strand_flow', label: 'strand_flow', type: 'autolaunched',
    variables: [{ name: 'ticket', type: 'text', isInput: true, isOutput: true }],
    nodes: [
        { id: 'start', type: 'start', label: 'Start' },
        { id: 'pause', type: 'pause_here', label: 'Pause' },
        { id: 'after', type: 'after_pause', label: 'After' },
        { id: 'end', type: 'end', label: 'End' },
    ],
    edges: [
        { id: 'e1', source: 'start', target: 'pause' },
        { id: 'e2', source: 'pause', target: 'after' },
        { id: 'e3', source: 'after', target: 'end' },
    ],
};

/** `tenantId`: the durable row is refused without an organization. */
const CTX = { event: 'test', tenantId: 'org_1', record: { id: 'rec_1' }, params: { ticket: 'TKT-9' } } as unknown as AutomationContext;

interface Replica {
    engine: AutomationEngine;
    store: SuspendedRunStore;
    state: { throws: boolean };
    restores: string[];
}

function engineOver(store: SuspendedRunStore): Replica {
    const restores: string[] = [];
    const engine = new AutomationEngine(traceLogger(restores), store);
    const state = { throws: true };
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
            if (state.throws) throw new Error('downstream node blew up');
            return { success: true };
        },
    } as never);
    engine.registerFlow('strand_flow', FLOW as never);
    return { engine, store, state, restores };
}

/** Pause the run, then resume it into the throwing node: the pause is consumed and the run is `failed`. */
async function strand(on: Replica): Promise<string> {
    const started = await on.engine.execute('strand_flow', CTX);
    expect(started.status).toBe('paused');
    const runId = started.runId as string;
    on.state.throws = true;
    expect((await on.engine.resume(runId)).success).toBe(false);
    expect(await on.engine.hasSuspendedRun(runId)).toBe(false);
    return runId;
}

describe('restore once: two engines over one database file', () => {
    let dir: string | undefined;
    const kernels: ObjectKernel[] = [];

    afterEach(async () => {
        for (const k of kernels.splice(0)) {
            try { await k.shutdown(); } catch { /* noop */ }
        }
        if (dir) { rmSync(dir, { recursive: true, force: true }); dir = undefined; }
    });

    function databaseFile(): string {
        dir = mkdtempSync(join(tmpdir(), 'os-restore-once-'));
        return join(dir, 'data.db');
    }

    /** One "process": its own kernel, ObjectQL and driver connection, over the shared file. */
    async function replica(file: string): Promise<Replica & { ql: ObjectQL }> {
        const kernel = new ObjectKernel({ logger: { level: 'fatal' } });
        kernels.push(kernel);
        await kernel.use(new ObjectQLPlugin());
        await kernel.use(new AutomationServicePlugin());
        await kernel.bootstrap();
        const ql = kernel.getService<ObjectQL>('objectql');
        const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: file }, useNullAsDefault: true });
        await driver.connect();
        // better-sqlite3 waits for a lock on the thread it was called on, and here
        // the engine that holds the lock runs on that same thread.
        await driver.execute('PRAGMA busy_timeout = 20');
        ql.registerDriver(driver, true);
        await ql.syncSchemas();
        const store = new ObjectStoreSuspendedRunStore(ql as unknown as SuspendedRunStoreEngine, traceLogger([]));
        return { ...engineOver(store), ql };
    }

    /** The terminal row is written unawaited; a replica that never saw the run reads only that row. */
    async function terminalLanded(on: Replica, runId: string, status = 'failed'): Promise<void> {
        for (let i = 0; i < 200; i++) {
            const row = await on.store.loadTerminal!(runId);
            if (row?.status === status && (status !== 'failed' || row.consumedSuspension)) return;
            await new Promise((r) => setTimeout(r, 5));
        }
        throw new Error(`the terminal row of '${runId}' never read '${status}'`);
    }

    /** The stored rows that hold the run's pause: the row keyed by the bare run id. */
    async function pausesOf(ql: ObjectQL, runId: string): Promise<Array<Record<string, unknown>>> {
        const rows = await (ql as any).find(TABLE, { where: { id: runId }, context: SYSTEM });
        return Array.isArray(rows) ? rows : [];
    }

    it('two restores in two processes: one restored, one refusal naming the run, one pause stored', async () => {
        const file = databaseFile();
        const a = await replica(file);
        const b = await replica(file);
        const c = await replica(file);
        const runId = await strand(a);
        await terminalLanded(b, runId);

        const both = await Promise.all([
            b.engine.restoreConsumedSuspension(runId, { requestedBy: 'alice' }),
            c.engine.restoreConsumedSuspension(runId, { requestedBy: 'bob' }),
        ]);

        const restored = both.filter((r) => r.restored);
        const refused = both.filter((r) => !r.restored);
        expect(restored).toHaveLength(1);
        expect(refused).toHaveLength(1);
        expect(refused[0].runId).toBe(runId);
        expect(refused[0].refusal).toBe('RUN_SUSPENDED');
        expect(refused[0].reason).toContain(`'${runId}'`);
        // The loser wrote nothing: one restore trace across both processes.
        expect([...b.restores, ...c.restores]).toHaveLength(1);
        const pauses = await pausesOf(a.ql, runId);
        expect(pauses).toHaveLength(1);
        expect(pauses[0].status).toBe('paused');
        expect(pauses[0].node_id).toBe('pause');

        // …and the one pause is a real one: the run resumes to its end once.
        c.state.throws = false;
        expect((await c.engine.resume(runId)).success).toBe(true);
        expect(await pausesOf(a.ql, runId)).toHaveLength(0);
    });

    it('the process that stranded the run and another one: still one restored, one refusal', async () => {
        const file = databaseFile();
        const a = await replica(file);
        const b = await replica(file);
        const runId = await strand(a);
        await terminalLanded(b, runId);

        // `a` restores off its own journal, `b` off the durable row.
        const both = await Promise.all([
            a.engine.restoreConsumedSuspension(runId),
            b.engine.restoreConsumedSuspension(runId),
        ]);

        expect(both.filter((r) => r.restored)).toHaveLength(1);
        expect(both.filter((r) => !r.restored).map((r) => r.refusal)).toEqual(['RUN_SUSPENDED']);
        expect([...a.restores, ...b.restores]).toHaveLength(1);
        expect(await pausesOf(a.ql, runId)).toHaveLength(1);
    });

    it('a restore of a run that was restored and has since COMPLETED is judged on the store: RUN_COMPLETED', async () => {
        const file = databaseFile();
        const a = await replica(file);
        const b = await replica(file);
        const runId = await strand(a);
        await terminalLanded(b, runId);

        expect((await b.engine.restoreConsumedSuspension(runId)).restored).toBe(true);
        b.state.throws = false;
        expect((await b.engine.resume(runId)).success).toBe(true);
        await terminalLanded(a, runId, 'completed');

        // `a` still holds its own journal copy of the strand; the store says the run ended.
        const fromA = await a.engine.restoreConsumedSuspension(runId);
        const fromB = await b.engine.restoreConsumedSuspension(runId);
        expect([fromA.refusal, fromB.refusal]).toEqual(['RUN_COMPLETED', 'RUN_COMPLETED']);
        expect(await pausesOf(a.ql, runId)).toHaveLength(0);
    });

    it('a restore of a run that was restored and has since FAILED again is judged on the store: restored again', async () => {
        const file = databaseFile();
        const a = await replica(file);
        const b = await replica(file);
        const runId = await strand(a);
        await terminalLanded(b, runId);

        expect((await b.engine.restoreConsumedSuspension(runId)).restored).toBe(true);
        // The resume strands it a second time: a new consumed suspension, a new terminal row.
        expect((await b.engine.resume(runId)).success).toBe(false);
        await terminalLanded(a, runId);

        const again = await a.engine.restoreConsumedSuspension(runId);
        expect(again.restored).toBe(true);
        expect(again.nodeId).toBe('pause');
        expect(await pausesOf(a.ql, runId)).toHaveLength(1);
    });

    it('a single restore answers as before, and the run resumes', async () => {
        const file = databaseFile();
        const a = await replica(file);
        const b = await replica(file);
        const runId = await strand(a);
        await terminalLanded(b, runId);

        const res = await b.engine.restoreConsumedSuspension(runId, { requestedBy: 'ops', reason: 'fixed' });
        expect(res).toEqual({
            restored: true,
            runId,
            reason: `Restored the suspension run '${runId}' consumed at node 'pause' — the run is resumable again; ` +
                're-issue the continuation',
            flowName: 'strand_flow',
            nodeId: 'pause',
            consumedAt: expect.any(String),
        });
        expect(await b.engine.hasSuspendedRun(runId)).toBe(true);
        expect((await b.engine.getRun(runId))?.status).toBe('paused');
        expect(b.restores).toHaveLength(1);
        // The restoring engine holds the pause it parked, as the plain write seated it.
        expect(b.engine.listSuspendedRuns()).toEqual([
            { runId, flowName: 'strand_flow', nodeId: 'pause', correlation: 'approval:req_1' },
        ]);

        b.state.throws = false;
        expect((await b.engine.resume(runId)).success).toBe(true);
    });

    it('a single restore after the flow\'s slot moved parks the run under the names it is filed under now', async () => {
        const file = databaseFile();
        const a = await replica(file);
        const b = await replica(file);
        const runId = await strand(a);
        await terminalLanded(b, runId);

        // On the restoring engine the run's key moved to a package's slot since it was stranded.
        slotsOf(b.engine).moveFlowRecords([{ from: 'strand_flow', to: 'com.acme.alpha/strand_flow' }]);

        expect((await b.engine.restoreConsumedSuspension(runId)).restored).toBe(true);
        const pauses = await pausesOf(a.ql, runId);
        expect(pauses).toHaveLength(1);
        expect(pauses[0]).toMatchObject({ flow_name: 'strand_flow', flow_package: 'com.acme.alpha' });
        expect(b.engine.listSuspendedRuns()).toEqual([
            { runId, flowName: 'com.acme.alpha/strand_flow', nodeId: 'pause', correlation: 'approval:req_1' },
        ]);
    });
});

describe('restore once: two engines over one shared in-memory store', () => {
    /** `inner`, with `takeConsumed` held until `gate` opens; `reached` resolves once this engine is at the write. */
    function heldAtPark(inner: InMemorySuspendedRunStore, gate: Promise<void>, reached: () => void): SuspendedRunStore {
        return new Proxy(inner, {
            get(target, prop, receiver) {
                const value = Reflect.get(target, prop, receiver);
                if (prop !== 'takeConsumed') return typeof value === 'function' ? value.bind(target) : value;
                return async (run: SuspendedRun, from: RunRecord) => { reached(); await gate; return target.takeConsumed(run, from); };
            },
        });
    }

    it('the loser reached the write after the winner parked: it refuses, and its own journal copy is spent', async () => {
        const shared = new InMemorySuspendedRunStore();
        let open!: () => void;
        const gate = new Promise<void>((r) => { open = r; });
        let atWrite!: () => void;
        const reached = new Promise<void>((r) => { atWrite = r; });
        const a = engineOver(heldAtPark(shared, gate, () => atWrite()));
        const b = engineOver(shared);
        const runId = await strand(a);

        // `a` has read "not parked" and is at the write when `b` restores.
        const fromA = a.engine.restoreConsumedSuspension(runId);
        await reached;
        const fromB = await b.engine.restoreConsumedSuspension(runId);
        open();
        const lost = await fromA;

        expect(fromB.restored).toBe(true);
        expect(lost.restored).toBe(false);
        expect(lost.refusal).toBe('RUN_SUSPENDED');
        expect(lost.reason).toContain(`'${runId}'`);
        expect(a.restores).toHaveLength(0);
        expect((await shared.list()).filter((r) => r.runId === runId)).toHaveLength(1);

        // The winner took the snapshot off the run's row, so the copy the
        // stranding engine kept of it is used up as well: with the winner's
        // pause gone, there is nothing left to put back.
        await shared.delete(runId);
        expect(await a.engine.inspectConsumedSuspension(runId)).toMatchObject({ repairable: false });
        expect((await a.engine.restoreConsumedSuspension(runId)).refusal).toBe('NO_CONSUMED_SUSPENSION');
    });

    it('a store that cannot park only-if-absent re-arms through the plain write, as before', async () => {
        const inner = new InMemorySuspendedRunStore();
        // Every member but the two a restore parks through: a third-party store written before they existed.
        const plain = new Proxy(inner, {
            get(target, prop, receiver) {
                if (prop === 'parkIfAbsent' || prop === 'takeConsumed') return undefined;
                const value = Reflect.get(target, prop, receiver);
                return typeof value === 'function' ? value.bind(target) : value;
            },
        }) as SuspendedRunStore;
        const a = engineOver(plain);
        const runId = await strand(a);

        const res = await a.engine.restoreConsumedSuspension(runId);
        expect(res.restored).toBe(true);
        expect(await inner.load(runId)).not.toBeNull();
    });
});
