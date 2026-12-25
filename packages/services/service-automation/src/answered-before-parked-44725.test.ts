// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The result of a nested run reaches the run that waits for it, also when the
 * nested run ends before the waiting run has stored its own pause.
 *
 * A `map` item (or a called flow) stores its pause first; the batch stores its
 * own after it. A timer or a program can answer the item in between. The batch
 * then has no stored pause to resume, so the result has to wait until the batch
 * has parked, whether a resume of the batch is parking it (item 2 and later) or
 * its first run is (item 1).
 *
 * The store below holds the write of the batch's pause until the case lets it
 * go, so every case answers the item inside that window, never beside it.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defineActionDescriptor } from '@objectstack/spec/automation';

import { registerMapNode } from './builtin/map-node.js';
import { registerSubflowNode } from './builtin/subflow-node.js';
import { AutomationEngine } from './engine.js';
import type { SuspendedRun } from './engine-resume.js';
import { InMemorySuspendedRunStore } from './suspended-run-store.js';

/** Holds the write of a pause of the flow named in `holding`, until released. */
class LateStore extends InMemorySuspendedRunStore {
    private holding: string | undefined;
    private reached!: () => void;
    private gate!: Promise<void>;

    /** Hold the next pause of `flowName`: `reached` once its write began, `release` to let it land. */
    hold(flowName: string): { reached: Promise<void>; release: () => void } {
        let release!: () => void;
        this.holding = flowName;
        this.gate = new Promise<void>((resolve) => { release = resolve; });
        return { reached: new Promise<void>((resolve) => { this.reached = resolve; }), release };
    }

    override async save(run: SuspendedRun): Promise<void> {
        if (run.flowName === this.holding) {
            this.holding = undefined;
            this.reached();
            await this.gate;
        }
        return super.save(run);
    }
}

const node = (id: string, type: string, config?: object) => ({ id, type, label: id, ...(config ? { config } : {}) });
const flow = (name: string, nodes: Array<{ id: string }>, extra: object = {}) => {
    const all = [node('start', 'start'), ...nodes, node('end', 'end')];
    return {
        name,
        label: name,
        type: 'autolaunched',
        variables: [{ name: 'answer', type: 'text', isInput: false, isOutput: true }],
        nodes: all,
        edges: all.slice(1).map((n, i) => ({ id: `${all[i]!.id}_${n.id}`, source: all[i]!.id, target: n.id })),
        ...extra,
    };
};
const each = node('each', 'map', {
    collection: { dialect: 'cel', source: '[1, 2, 3]' }, iteratorVariable: 'item', input: { item: { dialect: 'cel', source: 'item' } },
    flowName: 'one_item', outputVariable: 'result',
});
const call = node('call', 'subflow', { flowName: 'one_item', outputVariable: 'result' });
const after = node('after', 'after');

const errors: string[] = [];
const logger = {
    info() {}, warn() {}, debug() {},
    error(message: string) { errors.push(message); },
    child() { return logger; },
} as never;

let store: LateStore;
let engine: AutomationEngine;
/** What the step after the batch, or after the call, read. */
let results: unknown[];
/** Items that end at once instead of pausing. */
let inline: ReadonlySet<number>;
/** How many more times the step before the batch fails. */
let failures: number;

beforeEach(() => {
    errors.length = 0;
    results = [];
    inline = new Set();
    failures = 0;
    store = new LateStore();
    engine = new AutomationEngine(logger, store);
    engine.registerNodeExecutor({
        type: 'ask',
        descriptor: defineActionDescriptor({ type: 'ask', version: '1.0.0', name: 'Ask', supportsPause: true, resumeAuthority: 'any' }),
        async execute(node, variables) {
            const item = variables.get('item') as number;
            // The step asks for the answer by name, so a resume may supply it.
            const screen = { nodeId: node.id, title: 'Ask', fields: [{ name: 'answer', label: 'Answer', type: 'text' }] };
            if (!inline.has(item)) return { success: true, suspend: true, screen };
            variables.set('answer', `inline ${item}`);
            return { success: true };
        },
    });
    engine.registerNodeExecutor({
        type: 'after',
        async execute(_node, variables) {
            results.push(variables.get('result'));
            return { success: true };
        },
    });
    engine.registerNodeExecutor({
        type: 'flaky',
        async execute() {
            return failures-- > 0 ? { success: false, error: 'not yet' } : { success: true };
        },
    });
    const ctx = { logger, getService() { throw new Error('none'); } } as never;
    registerMapNode(engine, ctx);
    registerSubflowNode(engine, ctx);
    const oneItem = flow('one_item', [node('ask', 'ask')]);
    oneItem.variables.push({ name: 'item', type: 'number', isInput: true, isOutput: false });
    engine.registerFlow('one_item', oneItem as never);
    engine.registerFlow('batch', flow('batch', [each, after]) as never);
    engine.registerFlow('caller', flow('caller', [call, after]) as never);
    const retry = { errorHandling: { strategy: 'retry', maxRetries: 1, retryDelayMs: 0 } };
    engine.registerFlow('retried_batch', flow('retried_batch', [node('flaky', 'flaky'), each, after], retry) as never);
    engine.registerFlow('retried_caller', flow('retried_caller', [node('flaky', 'flaky'), call, after], retry) as never);
    engine.registerFlow('round', flow('round', [node('call', 'subflow', { flowName: 'batch', outputVariable: 'result' }), after]) as never);
});

afterEach(() => { vi.useRealTimers(); });

const parked = async (flowName: string) => (await store.list()).filter((run) => run.flowName === flowName);
/** The one item that waits for an answer. */
const waiting = async () => {
    const items = await parked('one_item');
    expect(items).toHaveLength(1);
    return items[0]!.runId;
};
const answer = (runId: string, value: string) => engine.resume(runId, { variables: { answer: value } });
/** Long enough for a result that waits for nothing to have been handed over, and lost. */
const aWhile = () => new Promise((resolve) => setTimeout(resolve, 20));

describe('the result of a run that ended reaches the run that waits for it, stored or not', () => {
    it('item 2, answered while the resume that started it is still storing the pause of the batch', async () => {
        await engine.execute('batch', {} as never);
        const late = store.hold('batch');
        const first = answer(await waiting(), 'one');
        await late.reached;

        const second = answer(await waiting(), 'two');
        await aWhile();
        late.release();
        expect((await first).success).toBe(true);
        expect((await second).success).toBe(true);

        expect(await parked('batch')).toHaveLength(1);
        expect((await answer(await waiting(), 'three')).success).toBe(true);
        expect(results).toEqual([[{ answer: 'one' }, { answer: 'two' }, { answer: 'three' }]]);
        expect(await store.list()).toEqual([]);
        expect(errors).toEqual([]);
    });

    it.each([
        ['the first run of the batch', 'batch', 0],
        ['a retry of the batch after its first run failed', 'retried_batch', 1],
    ])('item 1, answered while %s is still storing its pause', async (_name, batch, failing) => {
        failures = failing;
        const late = store.hold(batch);
        const started = engine.execute(batch, {} as never);
        await late.reached;

        const first = answer(await waiting(), 'one');
        await aWhile();
        late.release();
        expect((await started).status).toBe('paused');
        expect((await first).success).toBe(true);

        for (const value of ['two', 'three']) expect((await answer(await waiting(), value)).success).toBe(true);
        expect(results).toEqual([[{ answer: 'one' }, { answer: 'two' }, { answer: 'three' }]]);
        expect(await store.list()).toEqual([]);
        expect(errors).toEqual([]);
    });

    it.each([
        ['the first run of its caller', 'caller', 0],
        ['a retry of its caller', 'retried_caller', 1],
    ])('a called flow, answered while %s is still storing its pause', async (_name, caller, failing) => {
        failures = failing;
        const late = store.hold(caller);
        const started = engine.execute(caller, {} as never);
        await late.reached;

        const called = answer(await waiting(), 'yes');
        await aWhile();
        late.release();
        expect((await started).status).toBe('paused');
        expect((await called).success).toBe(true);
        expect(results).toEqual([{ answer: 'yes' }]);
        expect(await store.list()).toEqual([]);
        expect(errors).toEqual([]);
    });

    it('at every level: the last item ends its batch while the flow that called the batch is still storing its pause', async () => {
        inline = new Set([2, 3]);
        const late = store.hold('round');
        const started = engine.execute('round', {} as never);
        await late.reached;

        const first = answer(await waiting(), 'one');
        await aWhile();
        late.release();
        expect((await started).status).toBe('paused');
        expect((await first).success).toBe(true);
        // The batch's own next step, then the step of the flow that called it.
        expect(results).toEqual([[{ answer: 'one' }, { answer: 'inline 2' }, { answer: 'inline 3' }], { answer: undefined }]);
        expect(await store.list()).toEqual([]);
        expect(errors).toEqual([]);
    });

    it.each([
        ['every item, in the first run of the batch', [1, 2, 3]],
        ['the items after one that paused, in the resume of the batch', [2, 3]],
    ])('an item that ends inline waits for nothing: %s', async (_name, items) => {
        inline = new Set(items);
        // No timer ever fires here, so a wait could only end by the batch letting go.
        vi.useFakeTimers();
        const started = await engine.execute('batch', {} as never);
        if (started.status === 'paused') {
            expect((await answer(await waiting(), 'one')).success).toBe(true);
        }
        expect(vi.getTimerCount()).toBe(0);
        expect(results).toEqual([[{ answer: items.includes(1) ? 'inline 1' : 'one' }, { answer: 'inline 2' }, { answer: 'inline 3' }]]);
        expect(await store.list()).toEqual([]);
    });
});

describe('a wait that runs out', () => {
    it.each([
        ['an item, in the first run of its batch', 'batch', false, 'map item'],
        ['an item, in a resume of its batch', 'batch', true, 'map item'],
        ['a called flow, in the first run of its caller', 'caller', false, 'subflow'],
    ])('names the run, the run that waits for it and the way out: %s', async (_name, flowName, resumed, kind) => {
        let first: Promise<unknown> | undefined;
        if (resumed) await engine.execute(flowName, {} as never);
        const late = store.hold(flowName);
        if (resumed) first = answer(await waiting(), 'one');
        else first = engine.execute(flowName, {} as never);
        await late.reached;

        const ended = await waiting();
        vi.useFakeTimers();
        const answered = answer(ended, 'late');
        await vi.advanceTimersByTimeAsync(9_000);
        expect(errors).toEqual([]);
        await vi.advanceTimersByTimeAsync(2_000);
        expect((await answered).success).toBe(true);
        vi.useRealTimers();
        late.release();
        await first;

        const [waits] = await parked(flowName);
        expect(errors).toHaveLength(1);
        expect(errors[0]).toContain(`${kind} run '${ended}'`);
        expect(errors[0]).toContain(`'${waits!.runId}'`);
        expect(errors[0]).toContain(`cancelRun('${waits!.runId}')`);

        // What the line says holds: it is still there, waiting, and cancelling ends it.
        expect((await engine.resume(waits!.runId)).success).toBe(false);
        expect(await engine.cancelRun(waits!.runId)).toBe(true);
        expect(await store.list()).toEqual([]);
        expect(results).toEqual([]);
    });
});
