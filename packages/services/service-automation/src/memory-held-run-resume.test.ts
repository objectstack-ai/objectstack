// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A run held in memory is resumed only when its history can be read and does
 * not say that it has ended.
 *
 * A pause whose durable save failed is kept in the memory of the process that
 * parked it, and that process goes on answering for the run. The save can have
 * landed all the same, and another process can have ended the run since, so the
 * run's history row is asked first. A history that cannot be read decides
 * nothing: the caller is told that the store is unreachable, no step runs, and
 * the held pause stays for the next read.
 *
 * A `failed` row says that the run has ended when the pause the failure
 * consumed is the held one or a later one. An earlier one says nothing: a run
 * that was put back after a failure can wait beside such a row.
 */

import { describe, expect, it } from 'vitest';
import { defineActionDescriptor } from '@objectstack/spec/automation';
import { AutomationEngine, type RunRecord, type SuspendedRun, type SuspendedRunStore } from './engine.js';
import { registerMapNode } from './builtin/map-node.js';
import { registerSubflowNode } from './builtin/subflow-node.js';
import { bindCalledRunMarks, calledRunMarksOf } from './called-run-mark.js';
import { InMemorySuspendedRunStore } from './suspended-run-store.js';

type Rec = Record<string, unknown>;

const node = (id: string, type: string, more: Rec = {}) => ({ id, type, label: id, ...more });
const line = (name: string, ...nodes: Array<ReturnType<typeof node>>) => ({
    name, label: name, type: 'autolaunched', nodes,
    edges: nodes.slice(1).map((n, i) => ({ id: `e${i}`, source: nodes[i].id, target: n.id })),
});
const FLOWS = [
    line('two_steps', node('start', 'start'), node('first', 'ask'), node('between', 'step'), node('second', 'ask'), node('after', 'step'), node('end', 'end')),
    line('caller', node('start', 'start'), node('call', 'subflow', { config: { flowName: 'two_steps' } }), node('called', 'step'), node('end', 'end')),
    line('one_step', node('start', 'start'), node('item', 'ask'), node('end', 'end')),
    line('batch', node('start', 'start'), node('each', 'map', { config: { flowName: 'one_step', collection: [1, 2] } }), node('mapped', 'step'), node('end', 'end')),
];

/** How a process sees the shared store, switched while a case runs. */
interface Switches {
    /** `fails`: nothing is written. `lands`: the row is written, and neither the save nor the read-back answers. */
    save?: 'fails' | 'lands';
    history?: 'unreadable';
}

interface Process {
    engine: AutomationEngine;
    switches: Switches;
    /** The steps that ran in this process, in order. */
    ran: string[];
    /** The step that throws in this process. */
    throwsAt?: string;
    /** The last pause of each run this process handed to the store, whether the save landed or not. */
    pauses: Map<string, SuspendedRun>;
}

/** One engine over `shared`. `members` replaces store members; one replaced by `undefined` reads as absent. */
function processOver(shared: InMemorySuspendedRunStore, members: Rec = {}): Process {
    const switches: Switches = {};
    const pauses: Process['pauses'] = new Map();
    let readBackFails = false;
    const own: Rec = {
        save: async (run: SuspendedRun) => {
            pauses.set(run.runId, run);
            if (switches.save === undefined) return shared.save(run);
            if (switches.save === 'lands') {
                await shared.save(run);
                readBackFails = true;
            }
            throw new Error('the connection went away');
        },
        load: async (runId: string) => {
            if (readBackFails) {
                readBackFails = false;
                throw new Error('the connection went away');
            }
            return shared.load(runId);
        },
        loadTerminal: async (runId: string) => {
            if (switches.history === 'unreadable') throw new Error('history unreadable');
            return shared.loadTerminal(runId);
        },
        ...members,
    };
    const store = new Proxy(shared, {
        get(target, prop) {
            if (prop in own) return own[prop as string];
            const value = Reflect.get(target, prop, target);
            return typeof value === 'function' ? value.bind(target) : value;
        },
    }) as SuspendedRunStore;
    // The marks go with the store object, not with a member of it.
    bindCalledRunMarks(store, calledRunMarksOf(shared)!);
    const logger: Rec = { info() {}, warn() {}, error() {}, debug() {}, child() { return logger; } };
    const engine = new AutomationEngine(logger as never, store);
    const on: Process = { engine, switches, ran: [], pauses };
    const ctx = { logger, getService() { throw new Error('none'); } } as never;
    registerSubflowNode(engine, ctx);
    registerMapNode(engine, ctx);
    engine.registerNodeExecutor({
        type: 'ask',
        descriptor: defineActionDescriptor({ type: 'ask', version: '1.0.0', name: 'ask', supportsPause: true, resumeAuthority: 'any' }),
        async execute(n: { id: string }) { return { success: true, suspend: true, correlation: `ask:${n.id}` }; },
    } as never);
    engine.registerNodeExecutor({
        type: 'step',
        descriptor: defineActionDescriptor({ type: 'step', version: '1.0.0', name: 'step' }),
        async execute(n: { id: string }) {
            if (on.throwsAt === n.id) throw new Error('the step failed');
            on.ran.push(n.id);
            return { success: true };
        },
    } as never);
    for (const flow of FLOWS) engine.registerFlow(flow.name, flow as never);
    return on;
}

/** Park a new run on `on`, with the save of its pause answered as `save` says. */
async function park(on: Process, save: Switches['save'], flow = 'two_steps'): Promise<string> {
    on.switches.save = save;
    const started = await on.engine.execute(flow, {} as never);
    on.switches.save = undefined;
    expect(started.status).toBe('paused');
    return started.runId!;
}

/** Terminal rows are written unawaited. */
async function rowReads(shared: InMemorySuspendedRunStore, runId: string, holds: (row: RunRecord) => boolean): Promise<void> {
    for (let i = 0; i < 200; i++) {
        const row = await shared.loadTerminal(runId);
        if (row && holds(row)) return;
        await new Promise((r) => setTimeout(r, 5));
    }
    throw new Error(`the history row of '${runId}' never read as expected`);
}

const stranded = (row: RunRecord) => row.status === 'failed' && row.consumedSuspension !== undefined;

const heldBy = (on: Process) => on.engine.listSuspendedRuns().map((run) => run.nodeId);

/** Ways the other process ends the run it read from the store. */
const ENDS: Record<string, (other: Process, runId: string) => Promise<void>> = {
    completed: async (other, runId) => {
        expect(await other.engine.resume(runId)).toMatchObject({ success: true, status: 'paused' });
        expect((await other.engine.resume(runId)).success).toBe(true);
    },
    cancelled: async (other, runId) => {
        expect(await other.engine.cancelRun(runId, 'not needed')).toBe(true);
    },
};

describe('a run held in memory whose history cannot be read', () => {
    it('is not resumed, and goes on once its history can be read', async () => {
        const shared = new InMemorySuspendedRunStore();
        const a = processOver(shared);
        const runId = await park(a, 'fails');

        a.switches.history = 'unreadable';
        for (let i = 0; i < 2; i++) {
            const refused = await a.engine.resume(runId);
            expect(refused).toMatchObject({ success: false, code: 'STORE_UNAVAILABLE' });
            expect(refused.error).toContain('history unreadable');
        }
        await expect(a.engine.hasSuspendedRun(runId)).rejects.toThrow('history unreadable');
        await expect(a.engine.suspendedRunFlows([runId])).rejects.toThrow('history unreadable');
        await expect(a.engine.inspectConsumedSuspension(runId)).rejects.toThrow('history unreadable');
        expect(await a.engine.restoreConsumedSuspension(runId)).toMatchObject({ restored: false, refusal: 'STORE_UNAVAILABLE' });
        expect(a.ran).toEqual([]);
        expect(heldBy(a)).toEqual(['first']);

        a.switches.history = undefined;
        expect(await a.engine.hasSuspendedRun(runId)).toBe(true);
        expect(await a.engine.resume(runId)).toMatchObject({ success: true, status: 'paused' });
        expect((await a.engine.resume(runId)).success).toBe(true);
        expect(a.ran).toEqual(['between', 'after']);
    });

    it.each(Object.keys(ENDS))('is not resumed when another process has ended it as %s, before or after the history can be read', async (how) => {
        const shared = new InMemorySuspendedRunStore();
        const [a, b] = [processOver(shared), processOver(shared)];
        const runId = await park(a, 'lands');
        await ENDS[how](b, runId);
        await rowReads(shared, runId, (row) => row.status === how);
        const ranThere = [...b.ran];

        a.switches.history = 'unreadable';
        expect(await a.engine.resume(runId)).toMatchObject({ success: false, code: 'STORE_UNAVAILABLE' });
        a.switches.history = undefined;
        expect(await a.engine.resume(runId)).toMatchObject({ success: false, code: 'RUN_NOT_FOUND' });

        expect(await a.engine.hasSuspendedRun(runId)).toBe(false);
        expect(heldBy(a)).toEqual([]);
        expect(a.ran).toEqual([]);
        expect(b.ran).toEqual(ranThere);
    });

    it('is not cancelled, and is cancelled once its history can be read', async () => {
        const shared = new InMemorySuspendedRunStore();
        const a = processOver(shared);
        const runId = await park(a, 'fails');

        a.switches.history = 'unreadable';
        expect(await a.engine.cancelRun(runId)).toBe(false);
        expect(heldBy(a)).toEqual(['first']);

        a.switches.history = undefined;
        expect(await a.engine.cancelRun(runId)).toBe(true);
        expect(heldBy(a)).toEqual([]);
    });

    it('keeps the run that called it waiting', async () => {
        const shared = new InMemorySuspendedRunStore();
        const a = processOver(shared);
        const runId = await park(a, 'fails', 'caller');
        expect(heldBy(a).sort()).toEqual(['call', 'first']);
        const child = a.engine.listSuspendedRuns().find((run) => run.nodeId === 'first')!.runId;

        // The history of the called run only: the caller itself reads as waiting.
        const readable = shared.loadTerminal.bind(shared);
        shared.loadTerminal = async (id) => {
            if (id === child) throw new Error('history unreadable');
            return readable(id);
        };
        expect(await a.engine.resume(runId)).toMatchObject({ success: false, code: 'STORE_UNAVAILABLE' });
        expect(a.ran).toEqual([]);
        expect(heldBy(a).sort()).toEqual(['call', 'first']);

        shared.loadTerminal = readable;
        expect(await a.engine.resume(runId)).toMatchObject({ success: true, status: 'paused' });
        expect((await a.engine.resume(runId)).success).toBe(true);
        expect(a.ran).toEqual(['between', 'after', 'called']);
    });
});

describe('a run held in memory whose history can be read', () => {
    it.each(Object.keys(ENDS))('is not resumed when another process has ended it as %s', async (how) => {
        const shared = new InMemorySuspendedRunStore();
        const [a, b] = [processOver(shared), processOver(shared)];
        const runId = await park(a, 'lands');
        expect(heldBy(a)).toEqual(['first']);
        await ENDS[how](b, runId);
        await rowReads(shared, runId, (row) => row.status === how);

        expect(await a.engine.resume(runId)).toMatchObject({ success: false, code: 'RUN_NOT_FOUND' });
        expect(heldBy(a)).toEqual([]);
        expect(a.ran).toEqual([]);
    });

    it('is resumed over a store that keeps no history', async () => {
        const a = processOver(new InMemorySuspendedRunStore(), { loadTerminal: undefined });
        const runId = await park(a, 'fails');
        expect(await a.engine.resume(runId)).toMatchObject({ success: true, status: 'paused' });
        expect((await a.engine.resume(runId)).success).toBe(true);
        expect(a.ran).toEqual(['between', 'after']);
    });

    // A run that was put back waits beside the `failed` row of the failure it
    // was put back from. Where the put-back did not take the consumed pause off
    // that row, the row goes on holding it while the run waits.
    it.each([
        { over: 'a store that takes the pause off the row', putBack: {}, keeps: false },
        { over: 'a store that cannot', putBack: { takeConsumed: undefined }, keeps: true },
        { over: 'a store whose engine cannot', putBack: { takeConsumed: async () => 'unsupported' }, keeps: true },
    ])('is resumed when it was put back after a failure, over $over', async ({ putBack, keeps }) => {
        const shared = new InMemorySuspendedRunStore();
        const [a, b] = [processOver(shared), processOver(shared, putBack)];
        const runId = await park(b, undefined);
        b.throwsAt = 'between';
        expect((await b.engine.resume(runId)).success).toBe(false);
        await rowReads(shared, runId, stranded);
        expect((await b.engine.restoreConsumedSuspension(runId)).restored).toBe(true);
        expect((await shared.loadTerminal(runId))?.consumedSuspension !== undefined).toBe(keeps);

        // The run goes on in a process whose store has every member, and its next pause is not stored.
        a.switches.save = 'fails';
        expect(await a.engine.resume(runId)).toMatchObject({ success: true, status: 'paused' });
        a.switches.save = undefined;
        expect(await shared.load(runId)).toBeNull();

        expect(await a.engine.hasSuspendedRun(runId)).toBe(true);
        expect((await a.engine.resume(runId)).success).toBe(true);
        expect(a.ran).toEqual(['between', 'after']);
    });
});

/** Ways the other process fails the run it read from the store, and the steps that ran there up to then. */
const FAILS: Record<string, { how: (other: Process, runId: string) => Promise<void>; ranThere: string[]; left: string[] }> = {
    'at the held pause': {
        how: async (other, runId) => {
            other.throwsAt = 'between';
            expect((await other.engine.resume(runId)).success).toBe(false);
        },
        ranThere: [],
        left: ['between', 'after'],
    },
    'one pause later': {
        how: async (other, runId) => {
            expect(await other.engine.resume(runId)).toMatchObject({ success: true, status: 'paused' });
            other.throwsAt = 'after';
            expect((await other.engine.resume(runId)).success).toBe(false);
        },
        ranThere: ['between'],
        left: ['after'],
    },
};

describe('a run held in memory beside a failed history row', () => {
    it.each(Object.keys(FAILS))('is not resumed when another process has failed it %s, and a restore puts it back once', async (where) => {
        const { how, ranThere, left } = FAILS[where];
        const shared = new InMemorySuspendedRunStore();
        const [a, b] = [processOver(shared), processOver(shared)];
        const runId = await park(a, 'lands');
        expect(heldBy(a)).toEqual(['first']);
        await how(b, runId);
        await rowReads(shared, runId, stranded);

        expect(await a.engine.resume(runId)).toMatchObject({ success: false, code: 'RUN_NOT_FOUND' });
        expect(await a.engine.hasSuspendedRun(runId)).toBe(false);
        expect(heldBy(a)).toEqual([]);
        expect(a.ran).toEqual([]);
        expect(b.ran).toEqual(ranThere);

        expect(await a.engine.restoreConsumedSuspension(runId)).toMatchObject({ restored: true });
        for (const _pause of left) expect((await a.engine.resume(runId)).success).toBe(true);
        await rowReads(shared, runId, (row) => row.status === 'completed');
        expect(a.ran).toEqual(left);
        expect(b.ran).toEqual(ranThere);
        expect((await a.engine.restoreConsumedSuspension(runId)).restored).toBe(false);
    });

    // The one pause the row cannot tell apart: the run was put back at the very
    // pause the row still holds, and that pause could not be saved.
    it('is refused when it waits at the pause the row still holds, and a restore puts it back', async () => {
        const shared = new InMemorySuspendedRunStore();
        const b = processOver(shared, { takeConsumed: async () => 'unsupported', parkIfAbsent: undefined });
        const runId = await park(b, undefined);
        b.throwsAt = 'between';
        expect((await b.engine.resume(runId)).success).toBe(false);
        await rowReads(shared, runId, stranded);
        b.throwsAt = undefined;
        b.switches.save = 'fails';
        expect((await b.engine.restoreConsumedSuspension(runId)).restored).toBe(true);
        b.switches.save = undefined;
        expect(heldBy(b)).toEqual(['first']);

        expect(await b.engine.resume(runId)).toMatchObject({ success: false, code: 'RUN_NOT_FOUND' });
        expect(b.ran).toEqual([]);

        expect((await b.engine.restoreConsumedSuspension(runId)).restored).toBe(true);
        expect(await b.engine.resume(runId)).toMatchObject({ success: true, status: 'paused' });
        expect((await b.engine.resume(runId)).success).toBe(true);
        expect(b.ran).toEqual(['between', 'after']);
    });

    /** A `failed` row of a run `a` holds, whose snapshot is the held pause as `change` leaves it. */
    async function failedRow(shared: InMemorySuspendedRunStore, a: Process, runId: string, change: Rec, row: Rec = {}): Promise<void> {
        const held = a.pauses.get(runId)!;
        expect(held.steps.length).toBeGreaterThan(1);
        await shared.recordTerminal({
            runId: held.runId, flowName: held.flowName, status: 'failed', startedAt: held.startedAt,
            finishedAt: held.startedAt, steps: held.steps, consumedSuspension: { ...held, ...change }, ...row,
        } as RunRecord);
    }

    it('is not resumed when the row holds the held pause', async () => {
        const shared = new InMemorySuspendedRunStore();
        const a = processOver(shared);
        const runId = await park(a, 'fails');
        await failedRow(shared, a, runId, {});
        expect(await a.engine.resume(runId)).toMatchObject({ success: false, code: 'RUN_NOT_FOUND' });
        expect(heldBy(a)).toEqual([]);
        expect(a.ran).toEqual([]);
    });

    it.each([
        { holds: 'a pause with fewer steps', change: { steps: [] } },
        { holds: 'a longer log that took another branch', change: { steps: ['start', 'other', 'other', 'other'].map((nodeId) => ({ nodeId, status: 'success' })) } },
        { holds: 'a pause at another node', change: { nodeId: 'second' } },
        { holds: 'a pause with another correlation', change: { correlation: 'ask:other' } },
        { holds: 'a pause with no correlation', change: { correlation: undefined } },
        { holds: 'a pause with no step log', change: { steps: undefined } },
        { holds: 'no pause', row: { consumedSuspension: undefined } },
        { holds: 'the notice that the pause was dropped', row: { consumedSuspension: undefined, consumedSuspensionDropped: { bytes: 2, budget: 1, nodeId: 'first', correlation: 'ask:first' } } },
        { holds: 'the held pause, over a store that never takes one off its row', members: { takeConsumed: undefined } },
    ])('is resumed when the row holds $holds', async ({ change = {}, row, members }: { change?: Rec; row?: Rec; members?: Rec }) => {
        const shared = new InMemorySuspendedRunStore();
        const a = processOver(shared, members);
        const runId = await park(a, 'fails');
        await failedRow(shared, a, runId, change, row);

        expect(await a.engine.resume(runId)).toMatchObject({ success: true, status: 'paused' });
        expect((await a.engine.resume(runId)).success).toBe(true);
        expect(a.ran).toEqual(['between', 'after']);
    });

    it('is resumed when it waits at a later item of a map than the row, with as many steps', async () => {
        const shared = new InMemorySuspendedRunStore();
        const a = processOver(shared);
        const runId = await park(a, undefined, 'batch');
        const waiting = () => a.engine.listSuspendedRuns().find((run) => run.nodeId === 'each')!.correlation!;
        const item = () => waiting().slice('map:'.length);
        const earlier = waiting();
        a.switches.save = 'fails';
        expect((await a.engine.resume(item())).success).toBe(true);
        a.switches.save = undefined;
        expect(await shared.load(runId)).toBeNull();
        expect(waiting()).not.toBe(earlier);
        await failedRow(shared, a, runId, { correlation: earlier });

        expect(await a.engine.hasSuspendedRun(runId)).toBe(true);
        expect((await a.engine.resume(item())).success).toBe(true);
        expect(a.ran).toEqual(['mapped']);
        expect(await a.engine.hasSuspendedRun(runId)).toBe(false);
    });
});
