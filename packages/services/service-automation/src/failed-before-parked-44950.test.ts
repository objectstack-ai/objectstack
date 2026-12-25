// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The failure of a nested run reaches the run that waits for it, also when the
 * nested run fails before the waiting run has stored its own pause.
 *
 * A `map` item (or a called flow) stores its pause first; the batch stores its
 * own after it. An item answered in between can fail at its next step. The
 * batch then has no stored pause to fail, so the failure has to wait until the
 * batch has parked, as the result of an item that ends well does
 * (`answered-before-parked-44725.test.ts`). `map` is fail-fast: the first item
 * that fails fails the batch, and the items after it do not start.
 *
 * The store below holds the write of the batch's pause until the case lets it
 * go, so every case fails the item inside that window, never beside it.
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
const call = (id: string, flowName = 'one_item') => node(id, 'subflow', { flowName, outputVariable: 'result' });
const after = node('after', 'after');

const errors: string[] = [];
const logger = {
    info() {}, warn() {}, debug() {},
    error(message: string) { errors.push(message); },
    child() { return logger; },
} as never;

let store: LateStore;
let engine: AutomationEngine;
/** The items whose flow started, in order. */
let begun: unknown[];
/** How often the step after the batch, or after the call, ran. */
let afterRuns: number;
/** What an item that ends at once is answered with; the others pause. */
let inline: ReadonlyMap<unknown, string>;
/** How many more times the step before the batch fails. */
let failures: number;

beforeEach(() => {
    errors.length = 0;
    begun = [];
    afterRuns = 0;
    inline = new Map();
    failures = 0;
    store = new LateStore();
    engine = new AutomationEngine(logger, store);
    engine.registerNodeExecutor({
        type: 'ask',
        descriptor: defineActionDescriptor({ type: 'ask', version: '1.0.0', name: 'Ask', supportsPause: true, resumeAuthority: 'any' }),
        async execute(node, variables) {
            const item = variables.get('item');
            begun.push(item);
            // The step asks for the answer by name, so a resume may supply it.
            const screen = { nodeId: node.id, title: 'Ask', fields: [{ name: 'answer', label: 'Answer', type: 'text' }] };
            if (!inline.has(item)) return { success: true, suspend: true, screen };
            variables.set('answer', inline.get(item));
            return { success: true };
        },
    });
    engine.registerNodeExecutor({
        type: 'check',
        async execute(_node, variables) {
            return variables.get('answer') === 'bad' ? { success: false, error: 'boom' } : { success: true };
        },
    });
    engine.registerNodeExecutor({
        type: 'after',
        async execute() {
            afterRuns++;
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
    const oneItem = flow('one_item', [node('ask', 'ask'), node('check', 'check')]);
    oneItem.variables.push({ name: 'item', type: 'number', isInput: true, isOutput: false });
    engine.registerFlow('one_item', oneItem as never);
    engine.registerFlow('batch', flow('batch', [each, after]) as never);
    engine.registerFlow('caller', flow('caller', [call('call'), after]) as never);
    engine.registerFlow('calls_twice', flow('calls_twice', [call('call'), call('again'), after]) as never);
    const retry = { errorHandling: { strategy: 'retry', maxRetries: 1, retryDelayMs: 0 } };
    engine.registerFlow('retried_batch', flow('retried_batch', [node('flaky', 'flaky'), each, after], retry) as never);
    engine.registerFlow('retried_caller', flow('retried_caller', [node('flaky', 'flaky'), call('call'), after], retry) as never);
    engine.registerFlow('round', flow('round', [call('call', 'batch'), after]) as never);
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
/** Long enough for a failure that waits for nothing to have been handed over, and lost. */
const aWhile = () => new Promise((resolve) => setTimeout(resolve, 20));
/** Why each failed run of `flowName` failed, but for a first run that a retry followed. */
const failed = async (flowName: string) =>
    (await engine.listRuns(flowName)).filter((run) => run.status === 'failed' && !run.error?.includes('not yet')).map((run) => run.error);

describe('the failure of a nested run reaches the run that waits for it, stored or not', () => {
    it.each([
        ['an item', 'batch', [1, 2]],
        ['a called flow', 'calls_twice', [undefined, undefined]],
    ])('%s, failing while the resume that started it is still storing the pause of the run that waits', async (_name, flowName, items) => {
        await engine.execute(flowName, {} as never);
        const late = store.hold(flowName);
        const first = answer(await waiting(), 'one');
        await late.reached;

        const second = answer(await waiting(), 'bad');
        await aWhile();
        late.release();
        expect((await first).success).toBe(true);
        expect((await second).error).toContain('boom');

        expect(await store.list()).toEqual([]);
        expect(await failed(flowName)).toEqual([expect.stringMatching(/^subflow descendant failed: .*boom/)]);
        expect(begun).toEqual(items);
        expect(afterRuns).toBe(0);
        expect(errors).toEqual([]);
    });

    it.each([
        ['an item, in the first run of its batch', 'batch', 0],
        ['an item, in a retry of its batch after the first run failed', 'retried_batch', 1],
        ['a called flow, in the first run of its caller', 'caller', 0],
        ['a called flow, in a retry of its caller', 'retried_caller', 1],
    ])('%s, failing while that run is still storing its pause', async (_name, flowName, failing) => {
        failures = failing;
        const late = store.hold(flowName);
        const started = engine.execute(flowName, {} as never);
        await late.reached;

        const first = answer(await waiting(), 'bad');
        await aWhile();
        late.release();
        expect((await started).status).toBe('paused');
        expect((await first).error).toContain('boom');

        expect(await store.list()).toEqual([]);
        expect(await failed(flowName)).toEqual([expect.stringMatching(/^subflow descendant failed: .*boom/)]);
        expect(begun).toHaveLength(1);
        expect(afterRuns).toBe(0);
        expect(errors).toEqual([]);
    });

    it('at every level: an item fails its batch while the flow that called the batch is still storing its pause', async () => {
        const late = store.hold('round');
        const started = engine.execute('round', {} as never);
        await late.reached;

        const first = answer(await waiting(), 'bad');
        await aWhile();
        late.release();
        expect((await started).status).toBe('paused');
        expect((await first).success).toBe(false);

        expect(await store.list()).toEqual([]);
        for (const flowName of ['batch', 'round']) {
            expect(await failed(flowName)).toEqual([expect.stringMatching(/^subflow descendant failed: .*boom/)]);
        }
        expect(afterRuns).toBe(0);
        expect(errors).toEqual([]);
    });
});

describe('a failure whose waiting run is not on its way to a pause waits for nothing', () => {
    // No timer ever fires in these, so a wait could only end by the waiting run letting go.
    beforeEach(() => { vi.useFakeTimers(); });

    it('an item that fails at once in the first run of its batch', async () => {
        inline = new Map([[1, 'bad']]);
        expect((await engine.execute('batch', {} as never)).error).toContain('boom');
        expect(vi.getTimerCount()).toBe(0);
        expect(begun).toEqual([1]);
        expect(await store.list()).toEqual([]);
    });

    it('an item that fails at once in the resume of its batch', async () => {
        inline = new Map([[2, 'bad']]);
        await engine.execute('batch', {} as never);
        expect((await answer(await waiting(), 'one')).success).toBe(true);
        expect(vi.getTimerCount()).toBe(0);
        expect(begun).toEqual([1, 2]);
        expect(await failed('batch')).toEqual([expect.stringContaining('boom')]);
        expect(await store.list()).toEqual([]);
    });

    it('an item that fails after its batch has parked', async () => {
        await engine.execute('batch', {} as never);
        expect((await answer(await waiting(), 'bad')).success).toBe(false);
        expect(vi.getTimerCount()).toBe(0);
        expect(await failed('batch')).toEqual([expect.stringMatching(/^subflow descendant failed: .*boom/)]);
        expect(await store.list()).toEqual([]);
    });

    it('a called flow resumed through its caller, whose own resume is under way and waits for it', async () => {
        await engine.execute('caller', {} as never);
        const [caller] = await parked('caller');
        const answered = await answer(caller!.runId, 'bad');
        expect(answered.success).toBe(false);
        expect(answered.error).toContain('boom');
        expect(vi.getTimerCount()).toBe(0);
        expect(await failed('caller')).toEqual([expect.stringContaining('boom')]);
        expect(await store.list()).toEqual([]);
    });
});

describe('a wait that runs out', () => {
    it.each([
        ['an item, in the first run of its batch', 'batch', false],
        ['an item, in a resume of its batch', 'batch', true],
        ['a called flow, in the first run of its caller', 'caller', false],
    ])('names the run, the run that waits for it and the way out: %s', async (_name, flowName, resumed) => {
        let first: Promise<unknown> | undefined;
        if (resumed) await engine.execute(flowName, {} as never);
        const late = store.hold(flowName);
        if (resumed) first = answer(await waiting(), 'one');
        else first = engine.execute(flowName, {} as never);
        await late.reached;

        const ended = await waiting();
        vi.useFakeTimers();
        const answered = answer(ended, 'bad');
        await vi.advanceTimersByTimeAsync(9_000);
        expect(errors).toEqual([]);
        await vi.advanceTimersByTimeAsync(2_000);
        expect((await answered).error).toContain('boom');
        vi.useRealTimers();
        late.release();
        await first;

        const [waits] = await parked(flowName);
        expect(errors).toHaveLength(1);
        expect(errors[0]).toContain(`run '${ended}' failed`);
        expect(errors[0]).toContain(`cancelRun('${waits!.runId}')`);
        expect(errors[0]).toContain('Do not resume the parent');

        // What the line says holds: it is still parked, is not taken past the failed run, and cancelling ends it.
        expect((await engine.resume(waits!.runId)).success).toBe(false);
        expect(await engine.cancelRun(waits!.runId)).toBe(true);
        expect(await store.list()).toEqual([]);
        expect(afterRuns).toBe(0);
    });

    it('names the run one level up when that one does not park in time: the flow that called the batch', async () => {
        const late = store.hold('round');
        const started = engine.execute('round', {} as never);
        await late.reached;

        const item = await waiting();
        const [batch] = await parked('batch');
        vi.useFakeTimers();
        const answered = answer(item, 'bad');
        await vi.advanceTimersByTimeAsync(11_000);
        expect((await answered).error).toContain('boom');
        vi.useRealTimers();
        late.release();
        await started;

        // The batch had parked, so it failed with its item; only its caller is left.
        expect(await failed('batch')).toEqual([expect.stringContaining('boom')]);
        const [round] = await parked('round');
        expect(errors).toHaveLength(1);
        expect(errors[0]).toContain(`run '${batch!.runId}' failed`);
        expect(errors[0]).toContain(`cancelRun('${round!.runId}')`);
        expect(await engine.cancelRun(round!.runId)).toBe(true);
        expect(await store.list()).toEqual([]);
        expect(afterRuns).toBe(0);
    });
});
