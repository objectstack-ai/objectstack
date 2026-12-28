// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `errorHandling.strategy: 'continue_on_error'` — a flow that goes on past a
 * failed step (./continue-on-error.ts). One block per rule: what is passed
 * over, what still ends the run, and what the steps after a failed one read.
 */

import { beforeEach, describe, expect, it } from 'vitest';
import { defineActionDescriptor } from '@objectstack/spec/automation';
import { AutomationEngine, type NodeExecutor } from './engine.js';
import { registerLogicNodes } from './builtin/logic-nodes.js';
import { registerLoopNode } from './builtin/loop-node.js';
import { registerMapNode } from './builtin/map-node.js';
import { registerNotifyNode } from './builtin/notify-node.js';
import { registerParallelNode } from './builtin/parallel-node.js';
import { registerSubflowNode } from './builtin/subflow-node.js';
import { registerTryCatchNode } from './builtin/try-catch-node.js';
import { refuseNode } from './guard-refusal.js';

const logger: any = { info() {}, warn() {}, error() {}, debug() {}, child: () => logger };
const ctx: any = { logger, getService() { throw new Error('none'); } };
const cel = (source: string) => ({ dialect: 'cel', source });

type Node = { id: string; type: string; config?: Record<string, unknown>; [key: string]: unknown };

const node = (id: string, type: string, config?: Record<string, unknown>, more: object = {}): Node =>
    ({ id, type, label: id, ...(config ? { config } : {}), ...more });

/** `nodes` in a row, between a start and an end, plus any extra edges. */
function chain(name: string, nodes: Node[], more: Record<string, unknown> = {}): any {
    const all = [node('start', 'start'), ...nodes, node('end', 'end')];
    return {
        name, label: name, type: 'autolaunched',
        errorHandling: { strategy: 'continue_on_error' },
        nodes: all,
        edges: all.slice(1).map((n, i) => ({ id: `e${i}`, source: all[i]!.id, target: n.id })),
        ...more,
    };
}

let engine: AutomationEngine;
/** What ran, in order: each `mark` step adds its id, and in a loop its item. */
let ran: string[];
/** What a `look` step read, by the step's id. */
let seen: Record<string, unknown>;
let inTransaction: boolean;

beforeEach(() => {
    engine = new AutomationEngine(logger);
    ran = [];
    seen = {};
    inTransaction = false;
    engine.setOpenTransactionProbe(() => inTransaction);
    registerLogicNodes(engine, ctx);
    registerLoopNode(engine, ctx);
    registerParallelNode(engine, ctx);
    registerTryCatchNode(engine, ctx);
    registerMapNode(engine, ctx);
    registerSubflowNode(engine, ctx);
    const add = (type: string, execute: NodeExecutor['execute'], more: object = {}) =>
        engine.registerNodeExecutor({ type, execute, ...more } as NodeExecutor);
    add('mark', async (n, vars) => {
        ran.push(vars.has('item') ? `${n.id}:${String(vars.get('item'))}` : n.id);
        return { success: true };
    });
    add('look', async (n, vars) => {
        const names = (n.config as { names: string[] }).names;
        seen[n.id] = Object.fromEntries(names.map((name) => [name, vars.has(name) ? vars.get(name) : '(absent)']));
        return { success: true };
    });
    add('boom', async () => ({ success: false, error: 'kaboom' }));
    add('boom_throw', async () => { throw new Error('kaboom'); });
    // Writes `rec-<item>` to its output variable, and fails for the item `b`.
    add('save', async (n, vars) => {
        if (vars.get('item') === 'b') return { success: false, error: 'not saved' };
        const { outputVariable } = n.config as { outputVariable: string };
        vars.set(outputVariable, `rec-${String(vars.get('item'))}`);
        return { success: true, output: { id: `rec-${String(vars.get('item'))}` } };
    });
    add('guarded', async (n) => refuseNode(`${n.id}: the metadata is wrong`));
    // An approval whose request cannot be stored: a plain runtime failure.
    add('ask', async () => ({ success: false, error: 'the request could not be opened' }), {
        descriptor: defineActionDescriptor({ type: 'ask', version: '1.0.0', name: 'Ask', supportsPause: true, resumeAuthority: 'any' }),
    });
    add('park', async () => ({ success: true, suspend: true }), {
        descriptor: defineActionDescriptor({ type: 'park', version: '1.0.0', name: 'Park', supportsPause: true, resumeAuthority: 'any' }),
    });
});

const run = async (flow: any, context?: any) => {
    engine.registerFlow(flow.name, flow);
    return engine.execute(flow.name, context);
};

describe('continue_on_error — a failed step is recorded and the run goes on', () => {
    it.each(['boom', 'boom_throw'])('goes on past a step that fails (%s), completes, and counts it', async (type) => {
        const result = await run(chain('f', [node('bad', type), node('next', 'mark')]));

        expect(result).toMatchObject({ success: true, summary: { failed: 1 } });
        expect(ran).toEqual(['next']);
        const [stored] = await engine.listRuns('f');
        expect(stored!.status).toBe('completed');
        expect(stored!.steps.find((s) => s.nodeId === 'bad')).toMatchObject({ status: 'failure' });
    });

    it.each([[{ strategy: 'fail' }], [undefined]])('CONTROL: the default stops at the failed step (%o)', async (errorHandling) => {
        const result = await run(chain('f', [node('bad', 'boom'), node('next', 'mark')], { errorHandling }));

        expect(result.success).toBe(false);
        expect(ran).toEqual([]);
    });

    it("a stored flow that says the former 'continue' still stops at the failed step", async () => {
        const result = await run(chain('f', [node('bad', 'boom'), node('next', 'mark')], { errorHandling: { strategy: 'continue' } }));

        expect(result.success).toBe(false);
        expect(ran).toEqual([]);
        expect((await engine.getFlow('f'))!.errorHandling!.strategy).toBe('fail');
    });

    it('a failed branch no longer ends its sibling branches', async () => {
        const flow = chain('f', [node('bad', 'boom')]);
        flow.nodes.push(node('sibling', 'mark'));
        flow.edges.push({ id: 's1', source: 'start', target: 'sibling' });
        expect((await run(flow)).success).toBe(true);
        expect(ran).toEqual(['sibling']);
    });

    it('a fault edge wins: the handler runs, and the ordinary way does not', async () => {
        const flow = chain('f', [node('bad', 'boom'), node('next', 'mark')]);
        flow.nodes.push(node('handler', 'mark'));
        flow.edges.push({ id: 'x', source: 'bad', target: 'handler', type: 'fault' });
        expect((await run(flow)).success).toBe(true);
        expect(ran).toEqual(['handler']);
    });

    it('a failed step reads as `$error` and `<nodeId>.error` in the next one', async () => {
        await run(chain('f', [node('bad', 'boom'), node('read', 'look', { names: ['$error', 'bad.error'] })]));
        expect(seen.read).toEqual({
            $error: expect.objectContaining({ nodeId: 'bad' }),
            'bad.error': expect.anything(),
        });
    });

    it('retry is unchanged: the whole flow starts over, and a failed step stops each attempt', async () => {
        const result = await run(chain('f', [node('first', 'mark'), node('bad', 'boom'), node('next', 'mark')], {
            errorHandling: { strategy: 'retry', maxRetries: 1, backoffMs: 0 },
        }));
        expect(result.success).toBe(false);
        expect(ran).toEqual(['first', 'first']);
    });

    it('goes on after a pause too', async () => {
        const paused = await run(chain('f', [node('wait', 'park'), node('bad', 'boom'), node('next', 'mark')]));
        expect(paused.status).toBe('paused');
        const resumed = await engine.resume(paused.runId!);
        expect(resumed).toMatchObject({ success: true, summary: { failed: 1 } });
        expect(ran).toEqual(['next']);
    });
});

describe('continue_on_error — what still ends the run', () => {
    const stops = async (nodes: Node[], more: Record<string, unknown> = {}) => {
        const result = await run(chain('f', [...nodes, node('next', 'mark')], more));
        expect(result.success).toBe(false);
        expect(ran).toEqual([]);
        return result;
    };

    it('a guard refusal', async () => {
        expect((await stops([node('g', 'guarded')])).error).toContain('the metadata is wrong');
    });

    it('a guard refusal inside a loop body: the loop is not passed over in its place', async () => {
        await stops([node('each', 'loop', { collection: ['a', 'b'], iteratorVariable: 'item', body: { nodes: [node('g', 'guarded')], edges: [] } })]);
    });

    it('an approval that could not be opened: neither the approve nor the reject way runs', async () => {
        const flow = chain('f', [node('approve', 'ask'), node('pay', 'mark')]);
        flow.edges.find((e: any) => e.target === 'pay').label = 'approve';
        flow.nodes.push(node('refund', 'mark'));
        flow.edges.push({ id: 'r', source: 'approve', target: 'refund', label: 'reject' });
        expect((await run(flow)).success).toBe(false);
        expect(ran).toEqual([]);
    });

    it('an approval that could not be opened inside a parallel branch', async () => {
        await stops([node('both', 'parallel', { branches: [
            { name: 'one', nodes: [node('approve', 'ask')], edges: [] },
            { name: 'two', nodes: [node('b2', 'look', { names: [] })], edges: [] },
        ] })]);
    });

    it('a fault edge on such a step still works', async () => {
        const flow = chain('f', [node('approve', 'ask'), node('pay', 'mark')]);
        flow.nodes.push(node('handler', 'mark'));
        flow.edges.push({ id: 'x', source: 'approve', target: 'handler', type: 'fault' });
        expect((await run(flow)).success).toBe(true);
        expect(ran).toEqual(['handler']);
    });

    /** Branch on an amount that is missing: `otherwise` must not pay. */
    const branch = (config: Record<string, unknown> | undefined, edge: object) => {
        const flow = chain('f', [node('big', 'decision', config)]);
        flow.nodes.push(node('sign', 'mark'), node('pay', 'mark'));
        flow.edges = flow.edges.filter((e: any) => e.source !== 'big');
        flow.edges.push({ id: 'y', source: 'big', target: 'sign', ...edge }, { id: 'n', source: 'big', target: 'pay', isDefault: true });
        return flow;
    };

    it('a decision that cannot be computed, in its own conditions', async () => {
        const result = await run(branch({ conditions: [{ label: 'yes', expression: 'amount > 10000' }] }, { label: 'yes' }));
        expect(result.success).toBe(false);
        expect(ran).toEqual([]);
    });

    it('a decision that cannot be computed, on its edges', async () => {
        const result = await run(branch(undefined, { condition: 'amount > 10000' }));
        expect(result.success).toBe(false);
        expect(ran).toEqual([]);
    });

    // The default is what the variable holds before any step: taken for the
    // answer, "over 10000 needs approval, otherwise pay" would pay.
    it.each([
        ['its own conditions', { conditions: [{ label: 'yes', expression: 'amount > 10000' }] }, { label: 'yes' }],
        ['its own conditions, by `vars.`', { conditions: [{ label: 'yes', expression: 'vars.amount > 10000' }] }, { label: 'yes' }],
        ['its edges', undefined, { condition: 'amount > 10000' }],
    ])('a decision over a failed step\'s variable, which the flow declares with a default: in %s', async (_where, config, edge) => {
        const flow = branch(config, edge);
        flow.variables = [{ name: 'amount', type: 'number', defaultValue: 0 }];
        flow.nodes.push(node('sum', 'boom', { outputVariable: 'amount' }));
        flow.edges = flow.edges.filter((e: any) => e.source !== 'start');
        flow.edges.push({ id: 's1', source: 'start', target: 'sum' }, { id: 's2', source: 'sum', target: 'big' });
        expect((await run(flow)).success).toBe(false);
        expect(ran).toEqual([]);
        // CONTROL: with no failed step the default decides.
        flow.edges.find((e: any) => e.id === 's1').target = 'big';
        expect((await run(flow)).success).toBe(true);
        expect(ran).toEqual(['pay']);
    });

    /** A plugin's step that answers a branch label and does not say that it may pause. */
    const check = (labels: [string | undefined, string | undefined]) => {
        const flow = chain('f', [node('check', 'boom')]);
        flow.nodes.push(node('ok', 'mark'), node('not_ok', 'mark'));
        flow.edges = flow.edges.filter((e: any) => e.source !== 'check');
        ['ok', 'not_ok'].forEach((target, i) => flow.edges.push({ id: `c${i}`, source: 'check', target, ...(labels[i] ? { label: labels[i] } : {}) }));
        return flow;
    };

    it.each([[['pass', 'fail']], [['pass', undefined]]] as Array<[[string, string | undefined]]>)('a step of any type with a label on an out-edge: %j', async (labels) => {
        expect((await run(check(labels))).success).toBe(false);
        expect(ran).toEqual([]);
    });

    it('CONTROL: the same step with no label is passed over, and a label on its fault edge is none of these', async () => {
        const flow = check([undefined, undefined]);
        expect((await run(flow)).success).toBe(true);
        expect(ran).toEqual(['ok', 'not_ok']);
        ran = [];
        flow.edges.push({ id: 'x', source: 'check', target: 'end', type: 'fault', label: 'failed' });
        expect((await run(flow)).success).toBe(true);
        expect(ran).toEqual([]);
    });

    it('a step with a labelled out-edge inside a loop body: the loop is not passed over', async () => {
        await stops([node('each', 'loop', {
            collection: ['a', 'b'], iteratorVariable: 'item',
            body: { nodes: [node('check', 'boom'), node('pay', 'mark')], edges: [{ id: 'b1', source: 'check', target: 'pay', label: 'pass' }] },
        })]);
    });

    it('a called flow that refuses inside a loop body: the refusal does not become a completed run', async () => {
        const child = chain('declines', []);
        child.nodes[1].config = { outcome: 'refused', message: 'Not today' };
        engine.registerFlow('declines', child);
        const result = await stops([node('each', 'loop', {
            collection: ['a', 'b'], iteratorVariable: 'item',
            body: { nodes: [node('no', 'subflow', { flowName: 'declines' })], edges: [] },
        })]);
        expect(result.error).toContain('a refusal inside a structured region');
    });

    it('a pause where a run cannot pause: in a loop body, and on one way of a fork', async () => {
        await stops([node('each', 'loop', { collection: ['a', 'b'], iteratorVariable: 'item', body: { nodes: [node('hold', 'park')], edges: [] } })]);
        const fork = chain('g', [node('hold', 'park')]);
        fork.nodes.push(node('hold2', 'park'), node('late', 'mark'));
        fork.edges.push({ id: 'f2', source: 'start', target: 'hold2' }, { id: 'f3', source: 'hold2', target: 'late' });
        const result = await run(fork);
        expect(result.success).toBe(false);
        expect(ran).toEqual([]);
    });

    it('an undecidable edge inside a loop body: the loop is not passed over', async () => {
        await stops([node('each', 'loop', {
            collection: ['a', 'b'], iteratorVariable: 'item',
            body: {
                nodes: [node('first', 'look', { names: [] }), node('pay', 'mark')],
                edges: [{ id: 'b1', source: 'first', target: 'pay', condition: 'amount > 10000' }],
            },
        })]);
    });

    it('a type no installed plugin provides', async () => {
        const flow = chain('f', [node('gone', 'mark'), node('next', 'mark')]);
        engine.registerFlow('f', flow);
        engine.unregisterNodeExecutor('mark');
        expect((await engine.execute('f')).success).toBe(false);
    });

    it('a failure inside an open transaction', async () => {
        inTransaction = true;
        await stops([node('bad', 'boom')]);
    });

    it('a runaway loop of failing steps', async () => {
        const flow = chain('f', [node('bad', 'boom')]);
        flow.edges.push({ id: 'back', source: 'bad', target: 'bad', type: 'back' });
        const result = await run(flow);
        expect(result.success).toBe(false);
        expect(result.error).toContain('runaway loop');
    });
});

describe('continue_on_error — containers', () => {
    const each = (body: Node[], more: object = {}) => node('each', 'loop', {
        collection: ['a', 'b', 'c'], iteratorVariable: 'item',
        body: { nodes: body, edges: body.slice(1).map((n, i) => ({ id: `b${i}`, source: body[i]!.id, target: n.id })) },
        ...more,
    });

    it('loop: every item runs, and the failed item runs its remaining steps', async () => {
        const result = await run(chain('f', [each([node('rec', 'save', { outputVariable: 'saved' }), node('tell', 'mark')]), node('after', 'mark')]));
        expect(result).toMatchObject({ success: true, summary: { failed: 1 } });
        expect(ran.filter((r) => r.startsWith('tell'))).toEqual(['tell:a', 'tell:b', 'tell:c']);
        expect(ran.some((r) => r.startsWith('after'))).toBe(true);
    });

    it("loop: the failed item's later steps never read the previous item's record", async () => {
        const read: unknown[] = [];
        engine.registerNodeExecutor({
            type: 'peek',
            async execute(_n, vars) { read.push([vars.get('saved'), vars.get('rec.id'), vars.get('rec')]); return { success: true }; },
        } as NodeExecutor);
        await run(chain('f', [each([node('rec', 'save', { outputVariable: 'saved' }), node('p', 'peek')])]));
        expect(read).toEqual([['rec-a', 'rec-a', undefined], [undefined, undefined, { error: 'not saved' }], ['rec-c', 'rec-c', undefined]]);
    });

    it('a variable the flow declares with a default is unset too: the default is no answer', async () => {
        const read: unknown[] = [];
        engine.registerNodeExecutor({
            type: 'peek',
            async execute(_n, vars) { read.push(vars.get('saved')); return { success: true }; },
        } as NodeExecutor);
        await run(chain('f', [each([node('rec', 'save', { outputVariable: 'saved' }), node('p', 'peek')])], {
            variables: [{ name: 'saved', type: 'text', defaultValue: 'none' }],
        }));
        expect(read).toEqual(['rec-a', undefined, 'rec-c']);
    });

    it('parallel: a failed step does not end its branch or the other one', async () => {
        const result = await run(chain('f', [node('both', 'parallel', { branches: [
            { name: 'one', nodes: [node('bad', 'boom'), node('m1', 'mark')], edges: [{ id: 'p1', source: 'bad', target: 'm1' }] },
            { name: 'two', nodes: [node('m2', 'mark')], edges: [] },
        ] }), node('after', 'mark')]));
        expect(result.success).toBe(true);
        expect([...ran].sort()).toEqual(['after', 'm1', 'm2']);
    });

    it('try_catch: a failure in `try` still runs `catch`, at any depth; `catch` follows the flow', async () => {
        const inner = node('inner', 'loop', { collection: ['a'], iteratorVariable: 'item', body: { nodes: [node('bad', 'boom')], edges: [] } });
        const result = await run(chain('f', [node('guard', 'try_catch', {
            try: { nodes: [inner, node('skipped', 'mark')], edges: [{ id: 't', source: 'inner', target: 'skipped' }] },
            catch: { nodes: [node('bad2', 'boom'), node('caught', 'mark')], edges: [{ id: 'c', source: 'bad2', target: 'caught' }] },
        }), node('after', 'mark')]));
        expect(result.success).toBe(true);
        expect(ran.map((r) => r.split(':')[0])).toEqual(['caught', 'after']);
    });

    it('try_catch without a catch is one failed step of the flow', async () => {
        const result = await run(chain('f', [node('guard', 'try_catch', { try: { nodes: [node('bad', 'boom')], edges: [] } }), node('after', 'mark')]));
        expect(result.success).toBe(true);
        expect(ran).toEqual(['after']);
    });

    it.each([
        ['with no catch', { try: { nodes: [node('approve', 'ask')], edges: [] } }],
        ['in the catch', { try: { nodes: [node('bad', 'boom')], edges: [] }, catch: { nodes: [node('approve', 'ask')], edges: [] } }],
    ])('try_catch: an approval that could not be opened still ends the run (%s)', async (_where, config) => {
        const result = await run(chain('f', [node('guard', 'try_catch', config), node('after', 'mark')]));
        expect(result.success).toBe(false);
        expect(ran).toEqual([]);
    });

    describe('called flows', () => {
        const child = (errorHandling?: object) => engine.registerFlow('child', chain('child', [
            node('rec', 'save', { outputVariable: 'saved' }), node('later', 'mark'),
        ], { errorHandling, variables: [{ name: 'item', type: 'text', isInput: true }] }));
        const map = node('m', 'map', {
            flowName: 'child', collection: ['a', 'b', 'c'], iteratorVariable: 'item', input: { item: cel('item') }, outputVariable: 'results',
        });

        it('map: the batch goes past a failed item, whose slot says so', async () => {
            child();
            const result = await run(chain('f', [map, node('read', 'look', { names: ['results', 'm.count'] })]));
            expect(result).toMatchObject({ success: true, summary: { failed: 1 } });
            const read = seen.read as { results: unknown[]; 'm.count': number };
            expect(read.results).toHaveLength(3);
            expect(read.results[1]).toEqual({ $status: 'failed', $itemRunId: expect.any(String) });
            expect(read['m.count']).toBe(2);
        });

        it('CONTROL: under the default the first failed item fails the batch', async () => {
            child();
            const result = await run(chain('f', [map], { errorHandling: { strategy: 'fail' } }));
            expect(result.success).toBe(false);
            expect(ran).toEqual(['later:a']);
        });

        it("subflow: the caller's strategy is not the called flow's", async () => {
            child();
            const result = await run(chain('f', [node('call', 'subflow', { flowName: 'child', input: { item: 'b' } }), node('after', 'mark')]));
            expect(result.success).toBe(true);
            expect(ran).toEqual(['after']); // `later`, inside the called flow, did not run.
        });

        it("subflow: the called flow's strategy is not the caller's", async () => {
            child({ strategy: 'continue_on_error' });
            const result = await run(chain('f', [node('call', 'subflow', { flowName: 'child', input: { item: 'b' } }), node('bad', 'boom'), node('after', 'mark')], { errorHandling: undefined }));
            expect(result.success).toBe(false);
            expect(ran).toEqual(['later:b']);
        });
    });
});

describe('continue_on_error — a value the failed step owed', () => {
    beforeEach(() => {
        // `notify` declares its title and message as text slots; nothing is sent here.
        engine.registerNodeExecutor({
            type: 'notify',
            async execute(n) { ran.push(n.id); return { success: true }; },
        } as NodeExecutor);
    });
    const mail = (id: string, message: string) => node(id, 'notify', { recipients: ['usr_1'], title: 'Invoice', message });

    it('a text that names it fails its own step, and nothing goes out blank', async () => {
        const result = await run(chain('f', [
            node('inv', 'boom', { outputVariable: 'invoice' }),
            mail('by_variable', 'Your invoice {{ invoice.number }} is ready.'),
            mail('by_step', 'Your invoice {{ inv.number }} is ready.'),
            mail('plain', 'We are looking into it.'),
            mail('says_why', 'It failed: {{ inv.error }}'),
        ]));
        expect(result).toMatchObject({ success: true, summary: { failed: 3 } });
        expect(ran).toEqual(['plain', 'says_why']);
        const [stored] = await engine.listRuns('f');
        expect(JSON.stringify(stored!.steps.find((s) => s.nodeId === 'by_variable'))).toContain('failed earlier in this run');
    });

    it('a formula that names it fails its own step', async () => {
        const result = await run(chain('f', [
            node('inv', 'boom', { outputVariable: 'invoice' }),
            node('copy', 'assignment', { assignments: { number: cel('invoice.number') } }),
            node('next', 'mark'),
        ]));
        expect(result).toMatchObject({ success: true, summary: { failed: 2 } });
        expect(ran).toEqual(['next']);
    });

    it('a formula that reads an output of the failed step by its id fails its own step, in a loop too', async () => {
        const result = await run(chain('f', [node('each', 'loop', {
            collection: ['a', 'b', 'c'], iteratorVariable: 'item',
            body: {
                nodes: [node('rec', 'save', { outputVariable: 'saved' }), node('copy', 'assignment', { assignments: { number: cel('rec.id') } }), node('next', 'mark')],
                edges: [{ id: 'b1', source: 'rec', target: 'copy' }, { id: 'b2', source: 'copy', target: 'next' }],
            },
        })]));
        expect(result).toMatchObject({ success: true, summary: { failed: 2 } });
        expect(ran).toEqual(['next:a', 'next:b', 'next:c']);
    });

    it('a text over a variable the flow declares with a default fails its step too', async () => {
        await run(chain('f', [node('inv', 'boom', { outputVariable: 'invoice' }), mail('m', 'Invoice {{ invoice }}')], {
            variables: [{ name: 'invoice', type: 'text', defaultValue: '' }],
        }));
        expect(ran).toEqual([]);
    });

    describe("the flow's own closing text", () => {
        const made = (type: string, more: Record<string, unknown> = {}) => chain('f', [node('inv', type, { outputVariable: 'invoice' }), ...(more.wait ? [node('wait', 'park')] : [])], {
            successMessage: 'Invoice {{ invoice.number }} created',
        });

        it('is left out when it names a value a failed step owed, after a pause too', async () => {
            const result = await run(made('boom'));
            expect(result.success).toBe(true);
            expect(result.successMessage).toBeUndefined();
            const paused = await run(made('boom', { wait: true }));
            const resumed = await engine.resume(paused.runId!);
            expect(resumed.success).toBe(true);
            expect(resumed.successMessage).toBeUndefined();
        });

        it('is shown when it names none, and when nothing failed', async () => {
            const flow = made('boom');
            flow.successMessage = 'All done';
            expect((await run(flow)).successMessage).toBe('All done');
            expect((await run(made('mark'))).successMessage).toBe('Invoice  created');
        });

        it('says why the run failed only when it can', async () => {
            const flow = chain('f', [node('inv', 'boom', { outputVariable: 'invoice' }), node('g', 'guarded')], { errorMessage: 'Invoice {{ invoice.number }} failed' });
            const result = await run(flow);
            expect(result.success).toBe(false);
            expect(result.errorMessage).toBeUndefined();
            expect(result.error).toContain('the metadata is wrong');
        });
    });

    it('an end that refuses still refuses, whatever its text names', async () => {
        const flow = chain('f', [node('inv', 'boom', { outputVariable: 'invoice' })]);
        const end = flow.nodes[flow.nodes.length - 1];
        end.config = { outcome: 'refused', message: 'No invoice {{ invoice.number }}' };
        const blank = await run(flow);
        expect(blank.status).toBe('refused');
        // Left out, as the flow's own closing text is.
        expect(blank.refusalMessage).toBeUndefined();
        end.config = { outcome: 'refused', message: 'No invoice today: {{ inv.error }}' };
        expect(await run(flow)).toMatchObject({ status: 'refused', refusalMessage: 'No invoice today: kaboom' });
    });

    it('the platform\'s own notify step sends nothing: not by text, by template data, nor by recipient', async () => {
        const sent: any[] = [];
        const messaging = { async emit(n: any) { sent.push(n); return { notificationId: 'evt', delivered: 1, failed: 0 }; } };
        engine.unregisterNodeExecutor('notify');
        registerNotifyNode(engine, { logger, getService: (name: string) => (name === 'messaging' ? messaging : undefined) } as any);
        const send = (id: string, config: Record<string, unknown>) => node(id, 'notify', { recipients: ['usr_1'], title: 'Invoice', message: 'Ready.', ...config });
        const result = await run(chain('f', [
            node('inv', 'boom', { outputVariable: 'invoice' }),
            send('in_title', { title: 'Invoice {{ invoice.number }}' }),
            send('in_message', { message: 'Invoice {{ inv.number }} is ready.' }),
            send('in_link', { actionUrl: '/invoices/{{ invoice.id }}' }),
            send('in_recipient', { recipients: cel('[invoice.owner]') }),
            node('in_template', 'notify', { recipients: ['usr_1'], topic: 'invoice', template: 'invoice_ready', templateData: { number: cel('invoice.number') } }),
            send('whole', { message: 'We are looking into it.' }),
        ]));
        expect(result).toMatchObject({ success: true, summary: { failed: 6 } });
        expect(sent).toHaveLength(1);
        expect(JSON.stringify(sent)).toContain('We are looking into it.');
    });

    it('it still fails after a pause', async () => {
        const paused = await run(chain('f', [node('inv', 'boom', { outputVariable: 'invoice' }), node('wait', 'park'), mail('m', '{{ invoice.number }}')]));
        const resumed = await engine.resume(paused.runId!);
        expect(resumed).toMatchObject({ success: true, summary: { failed: 2 } });
        expect(ran).toEqual([]);
    });

    it('once another step has set the variable, the text goes out', async () => {
        await run(chain('f', [
            node('inv', 'boom', { outputVariable: 'invoice' }),
            node('set', 'assignment', { assignments: { invoice: 'A-1' } }),
            mail('m', '{{ invoice }}'),
        ]));
        expect(ran).toEqual(['m']);
    });

    it('a text over a value that was never owed renders blank as before', async () => {
        await run(chain('f', [node('bad', 'boom'), mail('m', 'Hello {{ nobody }}')]));
        expect(ran).toEqual(['m']);
    });

    it('a running total keeps its value through a failed round', async () => {
        const result = await run(chain('f', [
            node('zero', 'assignment', { assignments: { total: 5 } }),
            node('add', 'assignment', { assignments: { total: cel('total + missing_amount') } }),
            node('read', 'look', { names: ['total'] }),
        ]));
        expect(result).toMatchObject({ success: true, summary: { failed: 1 } });
        expect(seen.read).toEqual({ total: 5 });
    });
});

describe('continue_on_error — a dry run follows the same rule', () => {
    it('reports the failed step and the steps after it', async () => {
        const result: any = await engine.dryRun(chain('f', [
            node('add', 'assignment', { assignments: { total: cel('missing_amount + 1') } }),
            node('set', 'assignment', { assignments: { done: true } }),
        ]), { userId: 'usr_maker' });
        expect(result.status).toBe('completed');
        const ids = JSON.stringify(result.steps.map((s: any) => [s.nodeId, s.error !== undefined]));
        expect(ids).toContain('["add",true]');
        expect(ids).toContain('["set",false]');
    });
});
