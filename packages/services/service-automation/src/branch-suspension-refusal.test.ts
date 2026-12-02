// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [#38876] The branch refusal (`branch-suspension-refusal.ts`): a branch whose
// `subflow` / `map` child parks, where the run cannot park, fails the run.
// The approval-backed reproductions live with the approval service
// (`plugin-approvals/src/flow-route.integration.test.ts`); these pin the
// engine half on timer children:
//
//  - the refusal's fields, what it leaves in the suspended-run store, and the
//    boundary with the region refusal (inside a region body the region rule
//    names the fault, and a `try_catch` around it does not turn the run green);
//  - WHEN it fires: a fan-out answers at its first suspension and stores it as
//    base does (the step log it parks with ends at the node it parked on, and
//    a sibling that never settles keeps nothing waiting); a branch that then
//    suspends too, or ends in a branch or region refusal, fails the PARKED run
//    afterwards — in either arrival order the run ends `failed` and nothing is
//    left parked.

import { describe, it, expect, vi } from 'vitest';
import { defineActionDescriptor } from '@objectstack/spec/automation';
import { AutomationEngine } from './engine.js';
import { InMemorySuspendedRunStore } from './suspended-run-store.js';
import {
    registerSubflowNode,
    registerMapNode,
    registerLoopNode,
    registerParallelNode,
    registerTryCatchNode,
    registerWaitNode,
    registerLogicNodes,
} from './builtin/index.js';
import { FlowBranchSuspensionRefusalError, isBranchSuspensionRefusal } from './branch-suspension-refusal.js';
import { isGuardRefusal } from './guard-refusal.js';
import { withLoaderSetFromPull } from './loader-set.test-support.js';

function rig() {
    const logger: any = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
    logger.child = () => logger;
    const engine = withLoaderSetFromPull(new AutomationEngine(logger));
    const store = new InMemorySuspendedRunStore();
    engine.setSuspendedRunStore(store);
    const ctx = { logger, getService: () => undefined } as any;
    for (const register of [
        registerSubflowNode, registerMapNode, registerLoopNode, registerParallelNode,
        registerTryCatchNode, registerWaitNode, registerLogicNodes,
    ]) {
        (register as (e: AutomationEngine, c: unknown) => void)(engine, ctx);
    }
    // `delay` finishes after 40 ms: it decides which branch of a fan-out settles first.
    engine.registerNodeExecutor({
        type: 'delay',
        descriptor: defineActionDescriptor({ type: 'delay', version: '1.0.0', name: 'Delay' }),
        async execute() {
            await new Promise((r) => setTimeout(r, 40));
            return { success: true };
        },
    } as any);
    // `stuck` may pause and never settles.
    let release!: () => void;
    const never = new Promise<void>((r) => { release = r; });
    engine.registerNodeExecutor({
        type: 'stuck',
        descriptor: defineActionDescriptor({ type: 'stuck', version: '1.0.0', name: 'Stuck', supportsPause: true, resumeAuthority: 'any' }),
        async execute() {
            await never;
            return { success: true };
        },
    } as any);
    return { engine, logger, store, release };
}

type Node = Record<string, unknown>;
const START: Node = { id: 'start', type: 'start', label: 'Start' };
const node = (id: string, type = 'assignment', config: Record<string, unknown> = {}): Node => ({ id, type, label: id, config });
const end = (id: string): Node => ({ id, type: 'end', label: id });
const call = (id: string, flowName = 'deal_hold', type: 'subflow' | 'map' = 'subflow'): Node =>
    node(id, type, { flowName, ...(type === 'map' ? { collection: [1] } : {}) });
const edge = (id: string, source: string, target: string, extra: Record<string, unknown> = {}) => ({ id, source, target, ...extra });
const WAIT = (id: string): Node => ({ id, type: 'wait', label: id, waitEventConfig: { eventType: 'timer', timerDuration: 'PT1H' } });

/** A child that parks on a one-hour timer. */
const HOLD = {
    name: 'deal_hold', label: 'Hold', type: 'autolaunched',
    nodes: [START, WAIT('hold'), end('done')],
    edges: [edge('h1', 'start', 'hold'), edge('h2', 'hold', 'done')],
};
/** A child that CAN park (its wait is reachable) and does not: the gate's condition is false, so it ends. */
const MAYBE = {
    name: 'deal_maybe', label: 'Maybe', type: 'autolaunched',
    nodes: [START, node('gate'), WAIT('hold'), end('done')],
    edges: [
        edge('m0', 'start', 'gate'),
        edge('m1', 'gate', 'hold', { condition: 'false' }),
        edge('m2', 'gate', 'done', { isDefault: true }),
        edge('m3', 'hold', 'done'),
    ],
};

const flow = (name: string, nodes: Node[], edges: Array<Record<string, unknown>>) => ({ name, label: name, type: 'autolaunched', nodes, edges });

/** `start` fans out to two calls whose child parks. */
const FAN_OUT = flow('deal_fan_out', [START, call('sub_a'), call('sub_b', 'deal_hold', 'map'), end('a_done'), end('b_done')], [
    edge('f1', 'start', 'sub_a'), edge('f2', 'start', 'sub_b'), edge('f3', 'sub_a', 'a_done'), edge('f4', 'sub_b', 'b_done'),
]);

/** `x1` takes `c1` into a call whose child parks, then `c2` to `s_sync`. */
const SEQUENTIAL = flow('deal_sequential', [START, node('x1'), call('sub'), node('s_sync'), end('ok'), end('synced')], [
    edge('c0', 'start', 'x1'),
    edge('c1', 'x1', 'sub', { condition: 'true' }),
    edge('c2', 'x1', 's_sync', { condition: 'true' }),
    edge('c3', 'sub', 'ok'), edge('c4', 's_sync', 'synced'),
]);

/**
 * The reviewer's N2: `start` fans out to an outer `wait` and to `x1`, whose
 * sequential shape is refused. `slowFirst` puts a `delay` in front of the
 * outer wait, so the refusal arrives first (N2b).
 */
const outerWaitBesideSequential = (name: string, slowFirst = false) => flow(name, [
    START, ...(slowFirst ? [node('slow', 'delay')] : []), WAIT('outer_hold'), node('x1'), call('sub'), node('s_sync'),
    end('outer_done'), end('ok'), end('synced'),
], [
    ...(slowFirst ? [edge('o0', 'start', 'slow'), edge('o1', 'slow', 'outer_hold')] : [edge('o1', 'start', 'outer_hold')]),
    edge('o2', 'start', 'x1'),
    edge('c1', 'x1', 'sub', { condition: 'true' }),
    edge('c2', 'x1', 's_sync', { condition: 'true' }),
    edge('o3', 'outer_hold', 'outer_done'), edge('c3', 'sub', 'ok'), edge('c4', 's_sync', 'synced'),
]);

/** The reviewer's N1: an outer `wait` beside `x1`, which itself fans out to two calls whose child parks. */
const outerWaitBesideFanOut = (name: string) => flow(name, [
    START, WAIT('outer_hold'), node('x1'), call('sub_a'), call('sub_b'), end('outer_done'), end('a_done'), end('b_done'),
], [
    edge('o1', 'start', 'outer_hold'), edge('o2', 'start', 'x1'),
    edge('f1', 'x1', 'sub_a'), edge('f2', 'x1', 'sub_b'),
    edge('o3', 'outer_hold', 'outer_done'), edge('f3', 'sub_a', 'a_done'), edge('f4', 'sub_b', 'b_done'),
]);

/** An outer `wait` beside a `loop` whose body calls a child that parks: the region refusal arrives late. */
const outerWaitBesideRegion = (name: string) => flow(name, [
    START, WAIT('outer_hold'),
    node('box', 'loop', { collection: [1], iteratorVariable: 'item', body: { nodes: [call('step')], edges: [] } }),
    end('outer_done'), end('box_done'),
], [
    edge('o1', 'start', 'outer_hold'), edge('o2', 'start', 'box'),
    edge('o3', 'outer_hold', 'outer_done'), edge('o4', 'box', 'box_done'),
]);

/** The same fan-out as the body of a container node `box`. */
const inRegion = (kind: 'parallel' | 'try_catch') => {
    const body = {
        nodes: [node('entry'), call('sub_a'), call('sub_b'), node('exit')],
        edges: [edge('r1', 'entry', 'sub_a'), edge('r2', 'entry', 'sub_b'), edge('r3', 'sub_a', 'exit'), edge('r4', 'sub_b', 'exit')],
    };
    const box = kind === 'parallel'
        ? node('box', 'parallel', { branches: [{ name: 'a', ...body }, { name: 'b', nodes: [node('noop')], edges: [] }] })
        : node('box', 'try_catch', { try: body, catch: { nodes: [node('noop')], edges: [] } });
    return flow(`deal_region_${kind}`, [START, box, end('done')], [edge('e1', 'start', 'box'), edge('e2', 'box', 'done')]);
};

const tick = (ms = 10) => new Promise((r) => setTimeout(r, ms));

/** The run as it ends: the answer itself when it failed, else its record once it leaves `paused` (3 s at most). */
async function settled(engine: AutomationEngine, answer: any): Promise<{ status?: string; error?: string; steps?: any[] }> {
    if (answer.status !== 'paused') return answer;
    for (let i = 0; i < 300; i++) {
        const run: any = await engine.getRun(answer.runId);
        if (run && run.status !== 'paused') return run;
        await tick();
    }
    return (await engine.getRun(answer.runId)) as any;
}

/** The suspended-run store once nothing more is being parked or cancelled (3 s at most). */
async function parkedAfterSettling(engine: AutomationEngine): Promise<unknown[]> {
    let parked: unknown[] = [];
    for (let i = 0; i < 300; i++) {
        parked = await engine.listSuspendedRunsDurable();
        if (parked.length === 0) return parked;
        await tick();
    }
    return parked;
}

describe('[#38876] the branch refusal on the engine', () => {
    it('CONCURRENT: two calls whose child parks fail the run with the named refusal, and both children are cancelled', async () => {
        const { engine } = rig();
        engine.registerFlow(HOLD.name, HOLD);
        engine.registerFlow(FAN_OUT.name, FAN_OUT);
        const run = await settled(engine, await engine.execute(FAN_OUT.name, {} as any));
        expect(run.status).toBe('failed');
        expect(run.error).toContain("durable pause on concurrent branches: node 'start'");
        expect(run.error).toContain("node 'sub_a' (sub-flow 'deal_hold')");
        expect(run.error).toContain("node 'sub_b' (sub-flow 'deal_hold')");
        expect(await parkedAfterSettling(engine), 'nothing is left parked').toEqual([]);
    });

    it('SEQUENTIAL: a call whose child parks before a later true sibling fails the run at once, and the sibling never runs', async () => {
        const { engine } = rig();
        engine.registerFlow(HOLD.name, HOLD);
        engine.registerFlow(SEQUENTIAL.name, SEQUENTIAL);
        const result: any = await engine.execute(SEQUENTIAL.name, {} as any);
        expect(result).toMatchObject({ success: false, status: 'failed' });
        expect(result.error).toContain("durable pause before a later branch: node 'x1' took edge 'c1' ('x1' → 'sub')");
        expect(result.error).toContain("edge 'c2' ('x1' → 's_sync')");
        expect(await parkedAfterSettling(engine)).toEqual([]);
    });

    it('the refusal carries its facts as fields, is recognised by its symbol, and is a guard refusal (no fault edge routes it)', () => {
        const refusal = new FlowBranchSuspensionRefusalError({
            shape: 'sequential',
            forkNodeId: 'x1',
            suspendedEdge: { id: 'c1', target: 'sub' },
            suspended: [{ nodeId: 'sub', subFlowName: 'deal_hold' }],
            untakenEdges: [{ id: 'c2', target: 's_sync' }],
        });
        expect(isBranchSuspensionRefusal(refusal)).toBe(true);
        expect(isBranchSuspensionRefusal(new Error(refusal.message)), 'never by its text').toBe(false);
        expect(isGuardRefusal(refusal)).toBe(true);
        expect(refusal).toMatchObject({ shape: 'sequential', forkNodeId: 'x1', untakenEdges: [{ id: 'c2', target: 's_sync' }] });
    });

    it.each(['parallel', 'try_catch'] as const)('inside a `%s` body the region refusal names the fault, and the run fails rather than turning green', async (kind) => {
        const { engine } = rig();
        engine.registerFlow(HOLD.name, HOLD);
        const caller = inRegion(kind);
        engine.registerFlow(caller.name, caller);
        const result: any = await engine.execute(caller.name, {} as any);
        expect(result.success, 'a try_catch around it does not contain it').toBe(false);
        expect(result.error).toContain("durable pause inside a structured region: node 'sub_a' (sub-flow 'deal_hold')");
        expect(await parkedAfterSettling(engine), 'both children are cancelled, the later one as it parks').toEqual([]);
    });

    it('N2, refusal LATE: an outer wait parks first, then the sequential refusal beside it fails the parked run; s_sync never runs', async () => {
        const { engine, logger } = rig();
        engine.registerFlow(HOLD.name, HOLD);
        const shape = outerWaitBesideSequential('deal_n2');
        engine.registerFlow(shape.name, shape);
        const answer: any = await engine.execute(shape.name, {} as any);
        expect(answer.status, 'the outer wait parked first and the run answered as base does').toBe('paused');
        const run = await settled(engine, answer);
        expect(run.status).toBe('failed');
        expect(run.error).toContain("durable pause before a later branch: node 'x1' took edge 'c1'");
        expect(run.steps?.map((s: any) => s.nodeId), 'the failed record keeps the log it parked with').not.toContain('s_sync');
        expect(await engine.resume(answer.runId, {} as any), 'nothing is left to resume').toMatchObject({ success: false });
        expect(await parkedAfterSettling(engine)).toEqual([]);
        expect(logger.error.mock.calls.map((c: unknown[]) => String(c[0])).some((m: string) => m.includes(`run '${answer.runId}' was answered 'paused'`)))
            .toBe(true);
    });

    it('a parent waiting on that run as a `subflow` fails with it when it fails late', async () => {
        const { engine } = rig();
        engine.registerFlow(HOLD.name, HOLD);
        const child = outerWaitBesideSequential('deal_n2_child');
        engine.registerFlow(child.name, child);
        const parent = flow('deal_n2_parent', [START, call('run_child', 'deal_n2_child'), end('done')], [
            edge('p1', 'start', 'run_child'), edge('p2', 'run_child', 'done'),
        ]);
        engine.registerFlow(parent.name, parent);
        const answer: any = await engine.execute(parent.name, {} as any);
        expect(answer.status, 'the child parked on its outer wait, and the parent on the child').toBe('paused');
        const run = await settled(engine, answer);
        expect(run.status).toBe('failed');
        expect(run.error).toContain('subflow descendant failed: durable pause before a later branch');
        expect(await parkedAfterSettling(engine)).toEqual([]);
    });

    it('N2b, refusal FIRST: the same flow with the outer branch slower fails at execute, and the late outer wait leaves nothing parked', async () => {
        const { engine } = rig();
        engine.registerFlow(HOLD.name, HOLD);
        const shape = outerWaitBesideSequential('deal_n2b', true);
        engine.registerFlow(shape.name, shape);
        const result: any = await engine.execute(shape.name, {} as any);
        expect(result).toMatchObject({ success: false, status: 'failed' });
        expect(result.error).toContain("durable pause before a later branch: node 'x1' took edge 'c1'");
        await tick(80);
        expect(await parkedAfterSettling(engine)).toEqual([]);
    });

    it('N1: an outer wait beside a fan-out to two calls whose child parks: the run ends failed, both children cancelled', async () => {
        const { engine } = rig();
        engine.registerFlow(HOLD.name, HOLD);
        const shape = outerWaitBesideFanOut('deal_n1');
        engine.registerFlow(shape.name, shape);
        const run = await settled(engine, await engine.execute(shape.name, {} as any));
        expect(run.status).toBe('failed');
        expect(run.error).toContain('durable pause on concurrent branches');
        expect(await parkedAfterSettling(engine)).toEqual([]);
    });

    it('a REGION refusal collected after a sibling parked fails the parked run too', async () => {
        const { engine } = rig();
        engine.registerFlow(HOLD.name, HOLD);
        const shape = outerWaitBesideRegion('deal_region_late');
        engine.registerFlow(shape.name, shape);
        const run = await settled(engine, await engine.execute(shape.name, {} as any));
        expect(run.status).toBe('failed');
        expect(run.error).toContain('durable pause inside a structured region');
        expect(await parkedAfterSettling(engine)).toEqual([]);
    });

    it('P1b: a wait beside a call whose child can pause and does not parks with the step log ending at the wait, as on base', async () => {
        const { engine, store } = rig();
        engine.registerFlow(MAYBE.name, MAYBE);
        const shape = flow('deal_p1b', [START, node('fork'), WAIT('hold'), call('sub', 'deal_maybe'), node('s_after'), end('h_done'), end('s_done')], [
            edge('e0', 'start', 'fork'), edge('e1', 'fork', 'hold'), edge('e2', 'fork', 'sub'),
            edge('e3', 'hold', 'h_done'), edge('e4', 'sub', 's_after'), edge('e5', 's_after', 's_done'),
        ]);
        engine.registerFlow(shape.name, shape);
        const answer: any = await engine.execute(shape.name, {} as any);
        expect(answer.status).toBe('paused');
        const stored = await store.load(answer.runId);
        expect(stored?.steps.map((s) => s.nodeId)).toEqual(['start', 'fork', 'hold']);
        await tick(50);
        expect((await engine.getRun(answer.runId))?.status, 'a sibling that does not pause leaves the run parked').toBe('paused');
    });

    it('N4: one branch parks while a sibling that may pause never settles: the run answers paused and the pause is stored', async () => {
        const { engine, store, release } = rig();
        const shape = flow('deal_n4', [START, WAIT('hold'), node('stall', 'stuck'), end('h_done'), end('s_done')], [
            edge('e1', 'start', 'hold'), edge('e2', 'start', 'stall'), edge('e3', 'hold', 'h_done'), edge('e4', 'stall', 's_done'),
        ]);
        engine.registerFlow(shape.name, shape);
        const answer: any = await Promise.race([engine.execute(shape.name, {} as any), tick(2000).then(() => ({ status: 'NO ANSWER' }))]);
        expect(answer.status).toBe('paused');
        expect((await store.load(answer.runId))?.nodeId).toBe('hold');
        release();
    });

    it('CONTROL: one call whose child parks, beside a synchronous branch, parks the run as before', async () => {
        const { engine } = rig();
        engine.registerFlow(HOLD.name, HOLD);
        const oneCall = flow('deal_one_call', [START, call('sub_a'), node('s_sync'), end('a_done'), end('s_done')], [
            edge('f1', 'start', 'sub_a'), edge('f2', 'start', 's_sync'), edge('f3', 'sub_a', 'a_done'), edge('f4', 's_sync', 's_done'),
        ]);
        engine.registerFlow(oneCall.name, oneCall);
        const result: any = await engine.execute(oneCall.name, {} as any);
        expect(result.status).toBe('paused');
        await tick(50);
        const run = await engine.getRun(result.runId);
        expect(run?.status, 'nothing fails it afterwards').toBe('paused');
        expect(run?.steps.filter((s) => s.status === 'success').map((s) => s.nodeId), 'both branches ran')
            .toEqual(expect.arrayContaining(['s_sync', 'sub_a']));
    });
});
