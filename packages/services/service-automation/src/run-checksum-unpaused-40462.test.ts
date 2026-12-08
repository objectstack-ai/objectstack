// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #40462 — a run that never pauses records the checksum of the flow body it
 * ran, as a run that pauses and resumes does.
 *
 * `executeKey` stamps the run's body checksum (`$flowChecksum`,
 * `./run-flow-checksum.ts`) on the run's own context, but its terminal exits
 * wrote the run log with the caller's context, which carries no stamp. So a
 * run that finished in one leg answered `getRunFlowChecksum` with `undefined`
 * and its terminal row had no `flowChecksum`, while the same flow parked and
 * resumed recorded both (the resume writes from the persisted run context).
 *
 * Pinned on each terminal exit of the initial leg — completed, failed,
 * refused — through both reads (the in-memory entry and the durable row,
 * read again by a second engine over the same store), and on the exit that
 * fails before the first node through the in-memory entry (that run's row
 * does not land; see its case), beside the paused-then-resumed control
 * that was already right.
 */

import { describe, it, expect } from 'vitest';
import { defineActionDescriptor } from '@objectstack/spec/automation';

import { AutomationEngine } from './engine.js';
import { InMemorySuspendedRunStore } from './suspended-run-store.js';

/** `resumeAuthority: 'any'` is required of a pausing fixture since #5561. */
const HOLD_DESCRIPTOR = defineActionDescriptor({
    type: 'hold', version: '1.0.0', name: 'Hold',
    supportsPause: true, resumeAuthority: 'any',
});

function quietLogger(): never {
    const logger: Record<string, unknown> = { info() {}, warn() {}, error() {}, debug() {} };
    logger.child = () => logger;
    return logger as never;
}

function engineOver(store: InMemorySuspendedRunStore): AutomationEngine {
    const engine = new AutomationEngine(quietLogger(), store);
    engine.registerNodeExecutor({
        type: 'hold',
        descriptor: HOLD_DESCRIPTOR,
        async execute() { return { success: true, suspend: true, correlation: 'held' }; },
    } as never);
    engine.registerNodeExecutor({
        type: 'boom',
        async execute() { throw new Error('node failed'); },
    } as never);
    engine.sealNodeTypeVocabulary();
    return engine;
}

/** The one-node flow the card's probe names: a `start` and nothing else. */
function oneNodeFlow(name: string) {
    return { name, label: name, type: 'autolaunched', nodes: [{ id: 'start', type: 'start', label: 'Start' }], edges: [] };
}

/** start → `node` → end. */
function throughFlow(name: string, node: Record<string, unknown>) {
    return {
        name, label: name, type: 'autolaunched',
        nodes: [
            { id: 'start', type: 'start', label: 'Start' },
            { id: 'mid', label: 'Mid', ...node },
            { id: 'end', type: 'end', label: 'End' },
        ],
        edges: [
            { id: 'e1', source: 'start', target: 'mid' },
            { id: 'e2', source: 'mid', target: 'end' },
        ],
    };
}

/** start → `end` with `outcome: 'refused'`. */
function refusingFlow(name: string) {
    return {
        name, label: name, type: 'autolaunched',
        nodes: [
            { id: 'start', type: 'start', label: 'Start' },
            { id: 'end', type: 'end', label: 'End', config: { outcome: 'refused', message: 'no' } },
        ],
        edges: [{ id: 'e1', source: 'start', target: 'end' }],
    };
}

async function newestRun(engine: AutomationEngine, flowName: string) {
    const runs = await engine.listRuns(flowName, { limit: 1 });
    expect(runs.length).toBe(1);
    return runs[0]!;
}

/** `recordTerminal` is fire-and-forget; let it settle before reading the row. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

/**
 * The run's identity through both reads: the engine that ran it (its
 * in-memory entry) and a fresh engine over the same store (the terminal row).
 */
async function recordedChecksums(store: InMemorySuspendedRunStore, engine: AutomationEngine, runId: string) {
    await settle();
    return {
        entry: await engine.getRunFlowChecksum(runId),
        row: (await store.loadTerminal(runId))?.flowChecksum,
        afterRestart: await engineOver(store).getRunFlowChecksum(runId),
    };
}

describe('#40462 — a run that never pauses records the body it ran', () => {
    it('a one-node flow, completed in one leg: getRunFlowChecksum and the terminal row carry the body checksum', async () => {
        const store = new InMemorySuspendedRunStore();
        const engine = engineOver(store);
        engine.registerFlow('one_node', oneNodeFlow('one_node') as never);
        const armed = engine.getFlowBodyChecksum(await engine.getFlow('one_node'));
        expect(armed).toMatch(/^sha256:/);

        const result = await engine.execute('one_node', {} as never);
        expect(result.success, JSON.stringify(result)).toBe(true);
        const run = await newestRun(engine, 'one_node');
        expect(run.status).toBe('completed');

        expect(await recordedChecksums(store, engine, run.id)).toEqual({ entry: armed, row: armed, afterRestart: armed });
    });

    it('a run that fails in one leg records the body it ran', async () => {
        const store = new InMemorySuspendedRunStore();
        const engine = engineOver(store);
        engine.registerFlow('fails', throughFlow('fails', { type: 'boom' }) as never);
        const armed = engine.getFlowBodyChecksum(await engine.getFlow('fails'));

        const result = await engine.execute('fails', {} as never);
        expect(result.success, JSON.stringify(result)).toBe(false);
        const run = await newestRun(engine, 'fails');
        expect(run.status).toBe('failed');

        expect(await recordedChecksums(store, engine, run.id)).toEqual({ entry: armed, row: armed, afterRestart: armed });
    });

    it('a run refused in one leg records the body it ran', async () => {
        const store = new InMemorySuspendedRunStore();
        const engine = engineOver(store);
        engine.registerFlow('refuses', refusingFlow('refuses') as never);
        const armed = engine.getFlowBodyChecksum(await engine.getFlow('refuses'));

        const result = await engine.execute('refuses', {} as never);
        expect(result.status, JSON.stringify(result)).toBe('refused');
        const run = await newestRun(engine, 'refuses');

        expect(await recordedChecksums(store, engine, run.id)).toEqual({ entry: armed, row: armed, afterRestart: armed });
    });

    it('a run that fails before its first node (a record that holds itself) records the body it would have run', async () => {
        const store = new InMemorySuspendedRunStore();
        const engine = engineOver(store);
        engine.registerFlow('ring', oneNodeFlow('ring') as never);
        const armed = engine.getFlowBodyChecksum(await engine.getFlow('ring'));
        const ring: Record<string, unknown> = { id: 'r1' };
        ring.self = ring;
        const callerContext: Record<string, unknown> = { record: ring };

        const result = await engine.execute('ring', callerContext as never);
        expect(result, JSON.stringify({ ...result, summary: undefined })).toMatchObject({ success: false, status: 'failed' });
        const run = await newestRun(engine, 'ring');
        expect(run.status).toBe('failed');

        // The in-memory read only. The durable row of this run does not land
        // at all: the row carries the caller's trigger record, which holds
        // itself, and the store cannot serialise it (a separate defect, not
        // this card's; it is not pinned here either way).
        await settle();
        expect(await engine.getRunFlowChecksum(run.id)).toBe(armed);
        // The stamp rode a copy: the caller's object is not written.
        expect(Object.keys(callerContext)).toEqual(['record']);
    });

    it('the caller\'s context is left without the run\'s stamp', async () => {
        const store = new InMemorySuspendedRunStore();
        const engine = engineOver(store);
        engine.registerFlow('one_node', oneNodeFlow('one_node') as never);
        const callerContext: Record<string, unknown> = {};

        await engine.execute('one_node', callerContext as never);

        expect(callerContext).toEqual({});
    });

    it('control: a run that pauses and resumes records the same checksum the one-leg run does', async () => {
        const store = new InMemorySuspendedRunStore();
        const engine = engineOver(store);
        engine.registerFlow('held', throughFlow('held', { type: 'hold' }) as never);
        const armed = engine.getFlowBodyChecksum(await engine.getFlow('held'));

        const parked = await engine.execute('held', {} as never);
        expect(parked.status, JSON.stringify(parked)).toBe('paused');
        expect((await engine.resume(parked.runId!)).success).toBe(true);

        expect(await recordedChecksums(store, engine, parked.runId!)).toEqual({ entry: armed, row: armed, afterRestart: armed });
    });
});
