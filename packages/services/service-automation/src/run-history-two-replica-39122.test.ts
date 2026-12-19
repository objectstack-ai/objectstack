// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#39122] A `failed` entry in one replica's ring no longer outranks a restore
 * another replica took.
 *
 * Two engines over one store stand for two replicas. Replica A runs the resume
 * that strands the run: a fan-out after the pause, one branch throws (the run
 * ends `failed`), the other branch goes on and logs its steps into A's ring
 * entry after that end. Replica B then puts the run back
 * (`restoreConsumedSuspension`), which re-parks it in the store and logs
 * `paused` in B's ring only. Before the fix A's `getRun` answered its own
 * `failed` entry, late steps included, with no store read, for as long as the
 * run stayed parked: every reader on A (the approval step's ended-run reading,
 * the approvals dead-run and revise-window sweeps, the Runs surface) saw a live
 * restored run as ended. Measured on `main` 436b9381 with this harness: A read
 * `failed` with a step after its end on the default and the strict read, B read
 * `paused`.
 *
 * What it does not reach, measured with the same harness: a resume of the
 * restored run that lands on A reads `running` inside it (the advancing mark of
 * #38708 answers before the ring), so the approval step itself opens there.
 * The control below keeps that, and keeps the late branch's own reading on A
 * (`failed`, a step after the end), which the approval step refuses on.
 */

import { describe, it, expect } from 'vitest';
import { MemoryKV } from '@objectstack/service-cluster';
import type { AutomationContext } from '@objectstack/spec/contracts';
import { defineActionDescriptor } from '@objectstack/spec/automation';
import { AutomationEngine } from './engine.js';
import { InMemorySuspendedRunStore } from './suspended-run-store.js';
import { shareAdvancingRuns } from './advancing-run-registry.js';
import type { ExecutionLogEntry } from './engine-run-log.js';

const silent = { info() {}, warn() {}, error() {}, debug() {} } as never;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** start → pause → (boom ‖ slow → probe): a fan-out whose `slow` branch outlives a throwing `boom`. */
const FLOW = {
    name: 'fan_strand', label: 'Fan strand', type: 'autolaunched',
    nodes: [
        { id: 'start', type: 'start', label: 'Start' },
        { id: 'pause', type: 'pause_here', label: 'Pause' },
        { id: 'boom', type: 'boom_node', label: 'Boom' },
        { id: 'slow', type: 'slow_node', label: 'Slow' },
        { id: 'probe', type: 'probe_node', label: 'Probe' },
    ],
    edges: [
        { id: 'e1', source: 'start', target: 'pause' },
        { id: 'e2', source: 'pause', target: 'boom' },
        { id: 'e3', source: 'pause', target: 'slow' },
        { id: 'e4', source: 'slow', target: 'probe' },
    ],
};

const ctx = { event: 'test', record: { id: 'rec_1' }, params: {} } as unknown as AutomationContext;

/** The two facts the approval step's ended-run reading takes from `getRun`. */
function reading(run: ExecutionLogEntry | null): { status: string | null; stepAfterEnd: boolean } {
    if (!run) return { status: null, stepAfterEnd: false };
    const end = Date.parse(String(run.completedAt));
    const stepAfterEnd = Number.isFinite(end) && (run.steps ?? []).some((s) => Date.parse(String(s.completedAt)) > end);
    return { status: run.status, stepAfterEnd };
}

interface Replica {
    engine: AutomationEngine;
    /** What `probe` read on this replica, for the run it ran in. */
    probes: Array<ReturnType<typeof reading>>;
    /** Awaited inside `boom` before it decides, on this replica. */
    onBoom?: () => Promise<void>;
}

function replica(store: InMemorySuspendedRunStore, state: { throws: boolean }, kv?: MemoryKV): Replica {
    const engine = new AutomationEngine(silent, store);
    if (kv) shareAdvancingRuns(engine, kv);
    const self: Replica = { engine, probes: [] };
    engine.registerNodeExecutor({
        type: 'pause_here',
        descriptor: defineActionDescriptor({ type: 'pause_here', version: '1.0.0', name: 'pause_here', supportsPause: true, resumeAuthority: 'any' }),
        async execute() { return { success: true, suspend: true, correlation: 'approval:req_1' }; },
    } as never);
    engine.registerNodeExecutor({
        type: 'boom_node',
        descriptor: defineActionDescriptor({ type: 'boom_node', version: '1.0.0', name: 'boom_node' }),
        async execute() {
            await self.onBoom?.();
            if (state.throws) throw new Error('downstream node blew up');
            return { success: true };
        },
    } as never);
    engine.registerNodeExecutor({
        type: 'slow_node',
        descriptor: defineActionDescriptor({ type: 'slow_node', version: '1.0.0', name: 'slow_node' }),
        async execute() { await sleep(30); return { success: true }; },
    } as never);
    engine.registerNodeExecutor({
        type: 'probe_node',
        descriptor: defineActionDescriptor({ type: 'probe_node', version: '1.0.0', name: 'probe_node' }),
        async execute(_node: unknown, variables: Map<string, unknown>) {
            self.probes.push(reading(await engine.getRun(String(variables.get('$runId')))));
            return { success: true };
        },
    } as never);
    engine.registerFlow('fan_strand', FLOW as never);
    return self;
}

/** Strand a run on A through a fan-out with a late branch, and let the late branch finish there. */
async function strandOnA(a: Replica): Promise<string> {
    const started = await a.engine.execute('fan_strand', ctx);
    expect(started.status).toBe('paused');
    const runId = started.runId as string;
    const failed = await a.engine.resume(runId);
    expect(failed.success).toBe(false);
    await sleep(80);
    return runId;
}

const both = async (engine: AutomationEngine, runId: string) => [
    reading(await engine.getRun(runId)),
    reading(await engine.getRun(runId, { strict: true })),
];

describe('[#39122] a failed ring entry and a restore another replica took', () => {
    it('reads the restored run as paused on the replica that ran the failed resume, as on the one that restored it', async () => {
        const store = new InMemorySuspendedRunStore();
        const state = { throws: true };
        const a = replica(store, state);
        const b = replica(store, state);
        const runId = await strandOnA(a);

        // Control, before the restore: the late branch's own reading on A, and
        // A's reading after it — ended, with a step after the end. The approval
        // step refuses on exactly this, and the fix keeps it.
        expect(a.probes).toEqual([{ status: 'failed', stepAfterEnd: true }]);
        expect(await both(a.engine, runId)).toEqual([
            { status: 'failed', stepAfterEnd: true },
            { status: 'failed', stepAfterEnd: true },
        ]);

        const restored = await b.engine.restoreConsumedSuspension(runId, { requestedBy: 'ops' });
        expect(restored.restored).toBe(true);

        const parked = { status: 'paused', stepAfterEnd: false };
        expect(await both(b.engine, runId)).toEqual([parked, parked]);
        expect(await both(a.engine, runId)).toEqual([parked, parked]);
    });

    it('a resume of the restored run landing on A reads running inside it, and the finished run reads completed on both', async () => {
        const store = new InMemorySuspendedRunStore();
        const state = { throws: true };
        const a = replica(store, state);
        const b = replica(store, state);
        const runId = await strandOnA(a);
        await b.engine.restoreConsumedSuspension(runId);

        state.throws = false;
        a.probes.length = 0;
        expect((await a.engine.resume(runId)).success).toBe(true);
        expect(a.probes).toEqual([{ status: 'running', stepAfterEnd: false }]);
        expect(reading(await a.engine.getRun(runId)).status).toBe('completed');
        expect(reading(await b.engine.getRun(runId)).status).toBe('completed');
    });

    it('reads the later end when another replica restored the run and finished it', async () => {
        const store = new InMemorySuspendedRunStore();
        const state = { throws: true };
        const a = replica(store, state);
        const b = replica(store, state);
        const runId = await strandOnA(a);
        await b.engine.restoreConsumedSuspension(runId);
        state.throws = false;
        expect((await b.engine.resume(runId)).success).toBe(true);
        await sleep(80);

        expect((await both(a.engine, runId)).map((r) => r.status)).toEqual(['completed', 'completed']);
    });

    it('reads running while another replica advances the restored run, when the marks are shared', async () => {
        const kv = new MemoryKV();
        const store = new InMemorySuspendedRunStore();
        const state = { throws: true };
        const a = replica(store, state, kv);
        const b = replica(store, state, kv);
        const runId = await strandOnA(a);
        await b.engine.restoreConsumedSuspension(runId);

        state.throws = false;
        const inside: Array<Array<string | null>> = [];
        b.onBoom = async () => { inside.push((await both(a.engine, runId)).map((r) => r.status)); };
        expect((await b.engine.resume(runId)).success).toBe(true);
        expect(inside).toEqual([['running', 'running']]);
    });

    it('reads a cancel another replica took right after the restore, in the same millisecond', async () => {
        const store = new InMemorySuspendedRunStore();
        const state = { throws: true };
        const a = replica(store, state);
        const b = replica(store, state);
        const runId = await strandOnA(a);
        const failedAt = (await a.engine.getRun(runId))!.completedAt;
        await b.engine.restoreConsumedSuspension(runId);
        expect(await b.engine.cancelRun(runId, 'withdrawn')).toBe(true);
        // Pin the clock tie the CI box produced: the cancel's row carries the
        // failure's own instant.
        const load = store.loadTerminal.bind(store);
        store.loadTerminal = async (id: string) => {
            const row = await load(id);
            return row ? { ...row, finishedAt: String(failedAt) } : row;
        };
        expect((await store.loadTerminal(runId))?.status).toBe('cancelled');
        expect((await both(a.engine, runId)).map((r) => r.status)).toEqual(['cancelled', 'cancelled']);
    });

    it('reads its own failed row as the entry when the store spells the same instant another way', async () => {
        const store = new InMemorySuspendedRunStore();
        const state = { throws: true };
        const a = replica(store, state);
        const runId = await strandOnA(a);
        const failedAt = String((await a.engine.getRun(runId))!.completedAt);
        // A SQL timestamp column can hand the instant back re-spelled.
        const respelled = failedAt.replace(/\.(\d{3})Z$/, '.$1000+00:00');
        expect(respelled).not.toBe(failedAt);
        expect(Date.parse(respelled)).toBe(Date.parse(failedAt));
        const load = store.loadTerminal.bind(store);
        store.loadTerminal = async (id: string) => {
            const row = await load(id);
            return row ? { ...row, finishedAt: respelled } : row;
        };
        expect(await both(a.engine, runId)).toEqual([
            { status: 'failed', stepAfterEnd: true },
            { status: 'failed', stepAfterEnd: true },
        ]);
    });

    it('degrades to the ring entry on a store failure, and throws it on a strict read', async () => {
        const store = new InMemorySuspendedRunStore();
        const state = { throws: true };
        const a = replica(store, state);
        const runId = await strandOnA(a);
        const broken = new Error('store down');
        store.load = async () => { throw broken; };

        expect(reading(await a.engine.getRun(runId))).toEqual({ status: 'failed', stepAfterEnd: true });
        await expect(a.engine.getRun(runId, { strict: true })).rejects.toBe(broken);
    });

    it('does not ask the store for a completed ring entry', async () => {
        const store = new InMemorySuspendedRunStore();
        const state = { throws: false };
        const a = replica(store, state);
        const started = await a.engine.execute('fan_strand', ctx);
        const runId = started.runId as string;
        expect((await a.engine.resume(runId)).success).toBe(true);
        await sleep(80);
        let asked = 0;
        const load = store.load.bind(store);
        store.load = async (id: string) => { asked++; return load(id); };
        expect(reading(await a.engine.getRun(runId, { strict: true })).status).toBe('completed');
        expect(asked).toBe(0);
    });
});
