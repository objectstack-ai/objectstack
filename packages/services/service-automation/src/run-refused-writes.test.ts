// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `AutomationResult.refusedWrites`: a `create_record` step with a list goes on
 * past a record the platform refuses, so a run can answer `success: true` with
 * none of its records stored. The answer says so beside `success`.
 *
 * The real engine and the real nodes over a stub data engine that refuses a
 * record as ObjectQL does (a throw that declares its 4xx). The same case over a
 * real store is in `builtin/create-record-list.integration.test.ts`.
 */
import { describe, expect, it } from 'vitest';
import type { AutomationContext, AutomationResult } from '@objectstack/spec/contracts';
import { defineActionDescriptor } from '@objectstack/spec/automation';
import { AutomationEngine } from './engine.js';
import type { NodeExecutor } from './engine.js';
import { InMemorySuspendedRunStore } from './suspended-run-store.js';
import { registerCrudNodes } from './builtin/crud-nodes.js';
import { registerLoopNode } from './builtin/loop-node.js';
import { registerMapNode } from './builtin/map-node.js';
import { registerParallelNode } from './builtin/parallel-node.js';
import { registerSubflowNode } from './builtin/subflow-node.js';
import { registerTryCatchNode } from './builtin/try-catch-node.js';
import { foldRefusedWrites, foldWriteReports } from './run-refused-writes.js';

type Rec = Record<string, any>;

/** Refuses `bad…` (400), `dup…` (409), `marked…` (422 with an end-user text), `mute…` (a hook that crashed and declares a 4xx: no code); `boom` is a fault. Drops `locked`. */
const store = {
    async insert(object: string, row: Rec, options: Rec) {
        const name = String(row.name);
        if (name === 'boom') throw new Error('connection lost');
        if (name.startsWith('bad')) throw Object.assign(new Error(`${name} is too long`), { status: 400, code: 'VALIDATION_FAILED' });
        if (name.startsWith('dup')) throw Object.assign(new Error(`${name} is taken`), { status: 409, code: 'RESOURCE_CONFLICT' });
        if (name.startsWith('marked')) {
            throw Object.assign(new Error('rule R1'), { status: 422, code: 'VALIDATION_FAILED', userMessage: 'Return it first.' });
        }
        if (name.startsWith('mute')) {
            const innerMessage = "ReferenceError: 'nope' is not defined";
            throw Object.assign(new Error(innerMessage), { name: 'SandboxError', innerMessage, status: 400 });
        }
        if ('locked' in row) options?.onFieldsDropped?.({ object, fields: ['locked'], reason: 'readonly' });
        return { id: `${object}_${name}`, ...row };
    },
    // Declared, never called: with no rollback the step goes one by one, and an
    // engine without this member is not the platform's own.
    async insertMany() { throw new Error('not reached'); },
};

function makeEngine(): AutomationEngine {
    const logger: any = { info() {}, warn() {}, error() {}, debug() {}, child: () => logger };
    const ctx: any = { logger, getService: (n: string) => (n === 'data' ? store : undefined) };
    const engine = new AutomationEngine(logger, new InMemorySuspendedRunStore());
    for (const register of [registerCrudNodes, registerLoopNode, registerMapNode, registerParallelNode, registerSubflowNode, registerTryCatchNode]) {
        register(engine, ctx);
    }
    engine.registerNodeExecutor({
        type: 'hold',
        descriptor: defineActionDescriptor({ type: 'hold', version: '1.0.0', name: 'Hold', supportsPause: true, resumeAuthority: 'any' }),
        async execute() { return { success: true, suspend: true, correlation: 'held' }; },
    } as NodeExecutor);
    engine.registerNodeExecutor({ type: 'noop', async execute() { return { success: true }; } } as never);
    engine.registerNodeExecutor({ type: 'fail', async execute() { return { success: false, error: 'the last step failed' }; } } as never);
    return engine;
}

const cel = (source: string) => ({ dialect: 'cel', source });
/** Creates one `member` per name. */
const list = (id: string, names: string[], more: Rec = {}): Rec => ({
    id, type: 'create_record', label: id,
    config: { objectName: 'member', collection: names, iteratorVariable: 'person', fields: { name: cel('person') }, ...more },
});
const HOLD = { id: 'hold', type: 'hold', label: 'Hold' };

/** `start → NODES… → end`, and what `more` adds. */
function flow(name: string, nodes: Rec[], more: { end?: Rec; nodes?: Rec[]; edges?: Rec[] } = {}) {
    const line: Rec[] = [{ id: 'start', type: 'start', label: 'Start' }, ...nodes, { id: 'end', type: 'end', label: 'End', ...more.end }];
    return {
        name, label: name, type: 'autolaunched', runAs: 'user',
        nodes: [...line, ...(more.nodes ?? [])],
        edges: [...line.slice(1).map((n, i) => ({ id: `e${i}`, source: line[i]!.id, target: n.id })), ...(more.edges ?? [])],
    };
}

const CALLER = { userId: 'u1' } as AutomationContext;
async function run(...flows: Rec[]): Promise<AutomationResult> {
    const engine = makeEngine();
    for (const f of flows) engine.registerFlow(f.name, f as never);
    return engine.execute(flows[flows.length - 1]!.name, CALLER);
}

const TOO_LONG = { code: 'VALIDATION_FAILED', message: 'bad1 is too long' };
const NONE_WRITTEN = [{ object: 'member', total: 1, written: 0, refused: 1, first: TOO_LONG }];

describe('AutomationResult.refusedWrites — one run', () => {
    it('says that nothing was written beside `success: true`', async () => {
        const res = await run(flow('enroll', [list('enroll', ['bad1'])]));
        expect(res.success).toBe(true);
        expect(res.refusedWrites).toEqual(NONE_WRITTEN);
        // Nothing else moves.
        expect(res.status).toBeUndefined();
        expect(res.summary).toMatchObject({ acted: 0, failed: 0 });
    });

    it('says it when only some were refused, with the first reason', async () => {
        const res = await run(flow('enroll', [list('enroll', ['a', 'dup1', 'bad1', 'b'])]));
        expect(res.refusedWrites).toEqual([{
            object: 'member', total: 4, written: 2, refused: 2, first: { code: 'RESOURCE_CONFLICT', message: 'dup1 is taken' },
        }]);
    });

    it('carries the text its producer marked for the user', async () => {
        const res = await run(flow('enroll', [list('enroll', ['marked'])]));
        expect(res.refusedWrites?.[0]?.first).toEqual({ code: 'VALIDATION_FAILED', message: 'rule R1', userMessage: 'Return it first.' });
    });

    it('finds the first reason after more refusals without one than the step lists', async () => {
        const res = await run(flow('enroll', [list('enroll', [...Array.from({ length: 200 }, (_, i) => `mute${i}`), 'dup1'])]));
        expect(res.refusedWrites).toEqual([{
            object: 'member', total: 201, written: 0, refused: 201, first: { code: 'RESOURCE_CONFLICT', message: 'dup1 is taken' },
        }]);
    });

    it('is absent, never empty, when nothing was refused', async () => {
        for (const names of [['a', 'b'], []]) {
            const res = await run(flow('enroll', [list('enroll', names)]));
            expect(res.success).toBe(true);
            expect('refusedWrites' in res).toBe(false);
        }
    });

    it('adds up steps on one object and keeps objects apart', async () => {
        const res = await run(flow('enroll', [
            list('one', ['a', 'bad1']), list('two', ['bad2', 'bad3']), list('notes', ['dup1'], { objectName: 'note' }),
        ]));
        expect(res.refusedWrites).toEqual([
            { object: 'member', total: 4, written: 1, refused: 3, first: TOO_LONG },
            { object: 'note', total: 1, written: 0, refused: 1, first: { code: 'RESOURCE_CONFLICT', message: 'dup1 is taken' } },
        ]);
    });

    it('counts each pass of a loop and each branch of a parallel block', async () => {
        const loop = { id: 'loop', type: 'loop', label: 'L', config: { collection: [1, 2], iteratorVariable: 'n', body: { nodes: [list('in', ['a', 'bad1'])], edges: [] } } };
        expect((await run(flow('looped', [loop]))).refusedWrites).toEqual([{ object: 'member', total: 4, written: 2, refused: 2, first: TOO_LONG }]);
        const both = { id: 'both', type: 'parallel', label: 'P', config: { branches: [{ name: 'l', nodes: [list('l', ['bad1'])], edges: [] }, { name: 'r', nodes: [list('r', ['a', 'bad1'])], edges: [] }] } };
        expect((await run(flow('branched', [both]))).refusedWrites).toEqual([{ object: 'member', total: 3, written: 1, refused: 2, first: TOO_LONG }]);
    });

    it('is on the step the run log serves', async () => {
        const engine = makeEngine();
        engine.registerFlow('enroll', flow('enroll', [list('enroll', ['bad1'])]) as never);
        await engine.execute('enroll', CALLER);
        const [entry] = await engine.listRuns('enroll');
        expect(entry!.steps.find((s) => s.nodeId === 'enroll')?.refusedWrites).toEqual(NONE_WRITTEN);
    });
});

describe('AutomationResult.refusedWrites — how the run ends', () => {
    it('a run that fails later carries its own reason and not this', async () => {
        const res = await run(flow('enroll', [list('enroll', ['a', 'bad1']), { id: 'last', type: 'fail', label: 'Last' }]));
        expect(res.success).toBe(false);
        expect('refusedWrites' in res).toBe(false);
    });

    it('a run that ends `refused` carries it, and its dropped fields', async () => {
        const res = await run(flow('enroll', [
            list('enroll', ['a', 'bad1'], { fields: { name: cel('person'), locked: 'x' } }),
        ], { end: { config: { outcome: 'refused', message: 'Not today' } } }));
        expect(res).toMatchObject({ success: true, status: 'refused', refusalMessage: 'Not today' });
        expect(res.refusedWrites).toEqual([{ object: 'member', total: 2, written: 1, refused: 1, first: TOO_LONG }]);
        expect(res.droppedFields).toEqual([{ object: 'member', fields: ['locked'], reason: 'readonly' }]);
    });

    it('a paused run says nothing yet; its last answer covers the steps before the pause', async () => {
        const engine = makeEngine();
        engine.registerFlow('enroll', flow('enroll', [list('enroll', ['bad1']), HOLD, list('more', ['a', 'bad2'])]) as never);
        const paused = await engine.execute('enroll', CALLER);
        expect(paused.status).toBe('paused');
        expect('refusedWrites' in paused).toBe(false);
        const done = await engine.resume(paused.runId!);
        expect(done.refusedWrites).toEqual([{ object: 'member', total: 3, written: 1, refused: 2, first: TOO_LONG }]);
    });

    it('a run under `retry` answers the attempt that completed', async () => {
        const engine = makeEngine();
        let attempts = 0;
        engine.registerNodeExecutor({ type: 'flaky', async execute() { return ++attempts === 1 ? { success: false, error: '503' } : { success: true }; } } as never);
        engine.registerFlow('enroll', {
            ...flow('enroll', [list('enroll', ['bad1']), { id: 'flaky', type: 'flaky', label: 'F' }]),
            errorHandling: { strategy: 'retry', maxRetries: 1, backoffMs: 0 },
        } as never);
        const res = await engine.execute('enroll', CALLER);
        expect(attempts).toBe(2);
        expect(res.refusedWrites).toEqual(NONE_WRITTEN);
    });
});

describe('AutomationResult.refusedWrites — a refusal the flow handled is not told here', () => {
    const single = { id: 'one', type: 'create_record', label: 'One', config: { objectName: 'member', fields: { name: 'bad1' } } };
    const handler = { id: 'handler', type: 'noop', label: 'Handler' };

    it.each<[string, Rec]>([
        ['a `fault` edge', flow('f', [single], { nodes: [handler], edges: [{ id: 'x', source: 'one', target: 'handler', type: 'fault' }, { id: 'y', source: 'handler', target: 'end' }] })],
        ['`try_catch`', flow('f', [{ id: 'try', type: 'try_catch', label: 'T', config: { try: { nodes: [single], edges: [] }, catch: { nodes: [handler], edges: [] } } }])],
        ['`continue_on_error`', { ...flow('f', [single]), errorHandling: { strategy: 'continue_on_error' } }],
    ])('%s: absent, and counted in `summary.failed`', async (_name, f) => {
        const res = await run(f);
        expect(res.success).toBe(true);
        expect('refusedWrites' in res).toBe(false);
        expect(res.summary?.failed).toBe(1);
    });

    it('a list that a fault stopped keeps what was refused before it, when the flow goes on', async () => {
        const res = await run(flow('f', [list('enroll', ['a', 'bad1', 'boom', 'b'])], {
            nodes: [handler], edges: [{ id: 'x', source: 'enroll', target: 'handler', type: 'fault' }, { id: 'y', source: 'handler', target: 'end' }],
        }));
        expect(res.success).toBe(true);
        expect(res.refusedWrites).toEqual([{ object: 'member', total: 4, written: 1, refused: 1, first: TOO_LONG }]);
    });
});

describe('AutomationResult.refusedWrites — called flows', () => {
    const CHILD = flow('child', [list('enroll', ['a', 'bad1'])]);
    const ONE_CHILD = [{ object: 'member', total: 2, written: 1, refused: 1, first: TOO_LONG }];
    const sub = (flowName: string) => ({ id: 'sub', type: 'subflow', label: 'Sub', config: { flowName } });
    const each = (flowName: string, items: unknown[]) => ({ id: 'each', type: 'map', label: 'Each', config: { flowName, collection: items } });

    it('a `subflow` hands it up, also when the called flow ends `refused`', async () => {
        expect((await run(CHILD, flow('parent', [sub('child')]))).refusedWrites).toEqual(ONE_CHILD);
        const no = flow('child', [list('enroll', ['a', 'bad1'])], { end: { config: { outcome: 'refused', message: 'No' } } });
        const res = await run(no, flow('parent', [sub('child')]));
        expect(res.status).toBe('refused');
        expect(res.refusedWrites).toEqual(ONE_CHILD);
    });

    it('a `map` adds its items up, the one that ended `refused` included', async () => {
        expect((await run(CHILD, flow('parent', [each('child', [1, 2, 3])]))).refusedWrites)
            .toEqual([{ object: 'member', total: 6, written: 3, refused: 3, first: TOO_LONG }]);
        const no = flow('child', [list('enroll', ['a', 'bad1'])], { end: { config: { outcome: 'refused', message: 'No' } } });
        const res = await run(no, flow('parent', [each('child', [1, 2])]));
        expect(res.status).toBe('refused');
        expect(res.refusedWrites).toEqual(ONE_CHILD);
    });

    it('a called flow that failed hands none up', async () => {
        const failing = flow('child', [list('enroll', ['bad1']), { id: 'last', type: 'fail', label: 'Last' }]);
        const res = await run(failing, { ...flow('parent', [sub('child')]), errorHandling: { strategy: 'continue_on_error' } });
        expect(res.success).toBe(true);
        expect('refusedWrites' in res).toBe(false);
    });

    it.each(['subflow', 'map'] as const)('%s: a child that paused first hands it up, resumed by either run id', async (kind) => {
        for (const through of ['parent', 'child'] as const) {
            const engine = makeEngine();
            engine.registerFlow('child', flow('child', [HOLD, list('enroll', ['a', 'bad1'])]) as never);
            engine.registerFlow('parent', flow('parent', [kind === 'map' ? each('child', [1]) : sub('child'), { ...HOLD, id: 'confirm' }]) as never);
            const parked = await engine.execute('parent', CALLER);
            const child = (await engine.suspensionOf(parked.runId!))!.correlation!.slice(`${kind}:`.length);
            await engine.resume(through === 'child' || kind === 'map' ? child : parked.runId!);
            const done = await engine.resume(parked.runId!);
            expect(done.success, `${kind} through ${through}`).toBe(true);
            expect(done.refusedWrites, `${kind} through ${through}`).toEqual(ONE_CHILD);
        }
    });

    it('a child that paused and then ended `refused` hands it up, resumed by either run id', async () => {
        for (const through of ['parent', 'child'] as const) {
            const engine = makeEngine();
            engine.registerFlow('child', flow('child', [HOLD, list('enroll', ['a', 'bad1'])], { end: { config: { outcome: 'refused', message: 'No' } } }) as never);
            engine.registerFlow('parent', flow('parent', [sub('child')]) as never);
            const parked = await engine.execute('parent', CALLER);
            const child = (await engine.suspensionOf(parked.runId!))!.correlation!.slice('subflow:'.length);
            const answer = await engine.resume(through === 'child' ? child : parked.runId!);
            expect(answer.status, through).toBe('refused');
            expect(answer.refusedWrites, through).toEqual(ONE_CHILD);
            // Resumed by the child's id, the parent's end is in its log alone.
            const log = await engine.getRun(parked.runId!);
            expect(log?.status, through).toBe('refused');
            expect(log?.steps.find((s) => s.nodeId === 'sub')?.refusedWrites, through).toEqual(ONE_CHILD);
        }
    });
});

describe('foldRefusedWrites', () => {
    const entry = { object: 'a', total: 2, written: 1, refused: 1 };

    it('takes the first reason there is: a refusal without one does not hide the next', () => {
        const first = { code: 'VALIDATION_FAILED', message: 'm' };
        expect(foldRefusedWrites([[entry], [{ ...entry, first }]])).toEqual([{ object: 'a', total: 4, written: 2, refused: 2, first }]);
    });

    it('keeps the counts of an entry whose reason is off the shape', () => {
        for (const first of [{ code: 'NOT_A_WIRE_CODE', message: 'm' }, { message: 'm' }, 'm']) {
            expect(foldRefusedWrites([[{ ...entry, first }]])).toEqual([entry]);
        }
    });

    it('skips what is off the shape, throws on nothing and changes no input', () => {
        const input = [entry];
        expect(foldRefusedWrites([undefined, 'x', [null, { object: 'a' }, { ...entry, refused: 0 }], input, input]))
            .toEqual([{ object: 'a', total: 4, written: 2, refused: 2 }]);
        expect(input).toEqual([entry]);
        expect(entry).toEqual({ object: 'a', total: 2, written: 1, refused: 1 });
        expect(foldRefusedWrites([undefined, []])).toBeUndefined();
        expect(foldWriteReports([{}, {}])).toEqual({});
    });
});
