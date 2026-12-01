// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `getRun` answers a run's TERMINAL store row over a non-terminal entry in this
 * process's own ring.
 *
 * The ring (`executionLogs`) holds what THIS process saw of a run. A run that
 * paused here and was then resumed and finished by another process (a second
 * replica over the same store) leaves the ring saying `paused` while the store
 * holds the run's terminal row. `getRun` used to answer the ring first, so it
 * reported `paused` for a run that had completed — and the approvals plugin,
 * which reads a run that is paused with no pause left as stopped, could abandon
 * an approval that had finished.
 *
 * Pinned here, on the default read and the strict read alike:
 *  - a second engine finishes the run: the first engine's `getRun` answers the
 *    terminal row;
 *  - the terminal row is written straight to the store and no live pause is
 *    left: the same;
 *  - a terminal row AND a live pause (the shape an operator's restore of a
 *    failed run leaves, `consumed-suspension-restore.test.ts` pins it through
 *    the real door): the ring's `paused` entry answers;
 *  - no terminal row: the ring's own `paused` entry still answers, and the
 *    suspension row is not read for it;
 *  - a terminal ring entry answers with no store read at all (the cost bound);
 *  - either extra read fails: the default read answers the ring entry and
 *    logs that it did, the strict read throws the store's failure.
 */

import { describe, it, expect } from 'vitest';
import { defineActionDescriptor } from '@objectstack/spec/automation';
import type { AutomationContext } from '@objectstack/spec/contracts';
import { AutomationEngine } from './engine.js';
import type { RunRecord, SuspendedRun, SuspendedRunStore } from './engine.js';
import { InMemorySuspendedRunStore } from './suspended-run-store.js';

const HOLD_DESCRIPTOR = defineActionDescriptor({
    type: 'hold', version: '1.0.0', name: 'Hold',
    supportsPause: true, resumeAuthority: 'any',
});

function recordingLogger() {
    const warns: string[] = [];
    const logger = {
        info() {}, error() {}, debug() {},
        warn(msg: string) { warns.push(msg); },
        child() { return logger; },
    };
    return { logger: logger as never, warns };
}

const HELD_FLOW = {
    name: 'held_flow', label: 'held_flow', type: 'autolaunched',
    nodes: [
        { id: 'start', type: 'start', label: 's' },
        { id: 'hold', type: 'hold', label: 'h' },
        { id: 'end', type: 'end', label: 'e' },
    ],
    edges: [
        { id: 'e1', source: 'start', target: 'hold' },
        { id: 'e2', source: 'hold', target: 'end' },
    ],
};

/** One process: an engine over `store` that parks on `hold` until resumed. */
function replica(store: SuspendedRunStore, logger: never = recordingLogger().logger): AutomationEngine {
    const engine = new AutomationEngine(logger, store);
    engine.registerNodeExecutor({
        type: 'hold',
        descriptor: HOLD_DESCRIPTOR,
        async execute() { return { success: true, suspend: true, correlation: 'held' }; },
    } as never);
    engine.registerFlow('held_flow', HELD_FLOW as never);
    return engine;
}

const flush = () => new Promise<void>((r) => setTimeout(r, 0));

function terminalRow(runId: string, status: RunRecord['status']): RunRecord {
    const now = new Date().toISOString();
    return { runId, flowName: 'held_flow', status, startedAt: now, finishedAt: now, durationMs: 1, steps: [] };
}

/** Parks one run on `engine`; its ring now holds the run's `paused` entry. */
async function parkOne(engine: AutomationEngine): Promise<string> {
    const paused = await engine.execute('held_flow', { event: 'test' } as AutomationContext);
    expect(paused.status).toBe('paused');
    return paused.runId!;
}

/** A store whose reads are counted, and whose `loadTerminal` or `load` can be made to throw. */
function countingStore(inner: InMemorySuspendedRunStore, opts: { failLoadTerminal?: Error; failLoad?: Error } = {}) {
    const calls = { loadTerminal: 0, load: 0 };
    const store: SuspendedRunStore = {
        save: (run: SuspendedRun) => inner.save(run),
        load: async (runId: string) => {
            calls.load++;
            if (opts.failLoad) throw opts.failLoad;
            return inner.load(runId);
        },
        delete: (runId: string) => inner.delete(runId),
        claimSuspension: (runId, parkedAt) => inner.claimSuspension(runId, parkedAt),
        list: () => inner.list(),
        recordTerminal: (record: RunRecord) => inner.recordTerminal(record),
        listHistory: (flowName: string, limit: number) => inner.listHistory(flowName, limit),
        loadTerminal: async (runId: string) => {
            calls.loadTerminal++;
            if (opts.failLoadTerminal) throw opts.failLoadTerminal;
            return inner.loadTerminal(runId);
        },
    };
    return { store, calls };
}

describe('getRun: a terminal store row wins over a non-terminal ring entry', () => {
    for (const strict of [false, true]) {
        const read = strict ? 'strict read' : 'default read';

        it(`${read}: a run another engine finished answers its terminal row, not this ring's 'paused'`, async () => {
            const store = new InMemorySuspendedRunStore();
            const engineA = replica(store);
            const engineB = replica(store);

            const runId = await parkOne(engineA);
            expect((await engineA.getRun(runId, { strict }))!.status).toBe('paused');

            // The other process resumes and finishes the run.
            expect((await engineB.resume(runId)).success).toBe(true);
            await flush(); // recordTerminal is fire-and-forget
            expect((await store.loadTerminal(runId))?.status).toBe('completed');
            expect(await store.load(runId)).toBeNull();

            const run = await engineA.getRun(runId, { strict });
            expect(run!.status).toBe('completed');
            expect(run!.id).toBe(runId);
        });

        it(`${read}: a terminal row written straight to the store, with no live pause left, answers over this ring's 'paused'`, async () => {
            const store = new InMemorySuspendedRunStore();
            const engine = replica(store);
            const runId = await parkOne(engine);

            await store.recordTerminal(terminalRow(runId, 'cancelled'));
            await store.delete(runId);

            expect((await engine.getRun(runId, { strict }))!.status).toBe('cancelled');
        });

        it(`${read}: a terminal row beside a live pause leaves this ring's 'paused' entry the answer`, async () => {
            const inner = new InMemorySuspendedRunStore();
            const { store, calls } = countingStore(inner);
            const engine = replica(store);
            const runId = await parkOne(engine);

            // The run ended, and was then put back: its pause is live again.
            await inner.recordTerminal(terminalRow(runId, 'failed'));
            expect(await inner.load(runId)).not.toBeNull();

            expect((await engine.getRun(runId, { strict }))!.status).toBe('paused');
            expect(calls.loadTerminal).toBe(1);
            expect(calls.load).toBe(1);
        });

        it(`${read}: with no terminal row the ring's 'paused' entry answers, and the suspension row is not read`, async () => {
            const { store, calls } = countingStore(new InMemorySuspendedRunStore());
            const engine = replica(store);
            const runId = await parkOne(engine);

            const run = await engine.getRun(runId, { strict });
            expect(run!.status).toBe('paused');
            expect(calls.loadTerminal).toBe(1);
            expect(calls.load).toBe(0);
        });

        it(`${read}: a terminal ring entry answers with no store read`, async () => {
            const { store, calls } = countingStore(new InMemorySuspendedRunStore());
            const engine = replica(store);
            const runId = await parkOne(engine);
            expect((await engine.resume(runId)).success).toBe(true);
            await flush();
            calls.loadTerminal = 0;
            calls.load = 0;

            expect((await engine.getRun(runId, { strict }))!.status).toBe('completed');
            expect(calls.loadTerminal).toBe(0);
            expect(calls.load).toBe(0);
        });
    }

    it("default read: a failing terminal read answers this ring's 'paused' entry and logs that it did", async () => {
        const failure = new Error('store unreachable');
        const inner = new InMemorySuspendedRunStore();
        const { logger, warns } = recordingLogger();
        const engine = replica(inner, logger);
        const runId = await parkOne(engine);
        // Same ring, now reading through a store whose terminal read fails.
        engine.setSuspendedRunStore(countingStore(inner, { failLoadTerminal: failure }).store);

        const run = await engine.getRun(runId);
        expect(run!.status).toBe('paused');
        const record = warns.filter((w) => w.includes('durable run lookup failed'));
        expect(record).toHaveLength(1);
        expect(record[0]).toContain("DEGRADES to this process's own 'paused' entry");
    });

    it('strict read: a failing terminal read throws the store failure, not the ring entry', async () => {
        const failure = new Error('store unreachable');
        const inner = new InMemorySuspendedRunStore();
        const engine = replica(inner);
        const runId = await parkOne(engine);
        engine.setSuspendedRunStore(countingStore(inner, { failLoadTerminal: failure }).store);

        await expect(engine.getRun(runId, { strict: true })).rejects.toBe(failure);
    });

    it("default read: a failing live-pause read beside a terminal row answers this ring's 'paused' entry and logs that it did", async () => {
        const failure = new Error('store unreachable');
        const inner = new InMemorySuspendedRunStore();
        const { logger, warns } = recordingLogger();
        const engine = replica(inner, logger);
        const runId = await parkOne(engine);
        await inner.recordTerminal(terminalRow(runId, 'completed'));
        engine.setSuspendedRunStore(countingStore(inner, { failLoad: failure }).store);

        expect((await engine.getRun(runId))!.status).toBe('paused');
        const record = warns.filter((w) => w.includes('durable paused-run lookup failed'));
        expect(record).toHaveLength(1);
        expect(record[0]).toContain("DEGRADES to this process's own 'paused' entry");
    });

    it('strict read: a failing live-pause read beside a terminal row throws the store failure', async () => {
        const failure = new Error('store unreachable');
        const inner = new InMemorySuspendedRunStore();
        const engine = replica(inner);
        const runId = await parkOne(engine);
        await inner.recordTerminal(terminalRow(runId, 'completed'));
        engine.setSuspendedRunStore(countingStore(inner, { failLoad: failure }).store);

        await expect(engine.getRun(runId, { strict: true })).rejects.toBe(failure);
    });
});
