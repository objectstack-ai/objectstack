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

function rig<S extends InMemorySuspendedRunStore = InMemorySuspendedRunStore>(options: { store?: S | null } = {}) {
    const logger: any = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
    logger.child = () => logger;
    const engine = withLoaderSetFromPull(new AutomationEngine(logger));
    const store = (options.store === undefined ? new InMemorySuspendedRunStore() : options.store) as S;
    if (store) engine.setSuspendedRunStore(store);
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
    // `gate` waits until the test opens the gate its `config.key` names: it puts
    // a decision, a store write or a second late branch inside a window.
    const gates = new Map<string, { open: Promise<void>; release: () => void }>();
    const gateOf = (key: string) => {
        let gate = gates.get(key);
        if (!gate) {
            let release!: () => void;
            const open = new Promise<void>((r) => { release = r; });
            gate = { open, release };
            gates.set(key, gate);
        }
        return gate;
    };
    engine.registerNodeExecutor({
        type: 'gate',
        descriptor: defineActionDescriptor({ type: 'gate', version: '1.0.0', name: 'Gate' }),
        async execute(n: { config?: { key?: string } }) {
            await gateOf(String(n.config?.key)).open;
            return { success: true };
        },
    } as any);
    const open = (key: string) => gateOf(key).release();
    const errorLines = (): string[] => logger.error.mock.calls.map((c: unknown[]) => String(c[0]));
    return { engine, logger, store, release, open, errorLines };
}

type Node = Record<string, unknown>;
const START: Node = { id: 'start', type: 'start', label: 'Start' };
const node = (id: string, type = 'assignment', config: Record<string, unknown> = {}): Node => ({ id, type, label: id, config });
const end = (id: string): Node => ({ id, type: 'end', label: id });
const call = (id: string, flowName = 'deal_hold', type: 'subflow' | 'map' = 'subflow'): Node =>
    node(id, type, { flowName, ...(type === 'map' ? { collection: [1] } : {}) });
const edge = (id: string, source: string, target: string, extra: Record<string, unknown> = {}) => ({ id, source, target, ...extra });
const WAIT = (id: string): Node => ({ id, type: 'wait', label: id, waitEventConfig: { eventType: 'signal', signalName: 'decided' } });

/** A child that parks on a wait its caller ends. */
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

/** Poll `probe` until it answers truthy (3 s at most); answers its last value. */
async function until<T>(probe: () => T | Promise<T>): Promise<T> {
    let value = await probe();
    for (let i = 0; i < 300 && !value; i++) {
        await tick();
        value = await probe();
    }
    return value;
}

/** A gate in front of the late branch: `late` → `x1`, whose true edge enters `sub` (child parks) before a true edge to `s_sync`. */
const LATE_SEQUENTIAL = { nodes: [node('late', 'gate', { key: 'late' }), node('x1'), call('sub'), node('s_sync'), end('ok'), end('synced')], edges: [
    edge('l0', 'start', 'late'), edge('l1', 'late', 'x1'),
    edge('c1', 'x1', 'sub', { condition: 'true' }), edge('c2', 'x1', 's_sync', { condition: 'true' }),
    edge('c3', 'sub', 'ok'), edge('c4', 's_sync', 'synced'),
] };
/** A gate in front of a call whose child parks: the late branch SUSPENDS. */
const lateCall = (id: string, key = id) => ({ nodes: [node(`g_${id}`, 'gate', { key }), call(id), end(`${id}_done`)], edges: [
    edge(`g0_${id}`, 'start', `g_${id}`), edge(`g1_${id}`, `g_${id}`, id), edge(`g2_${id}`, id, `${id}_done`),
] });

/**
 * `start` fans out to `outer_hold` (a wait) and to `late`. What follows the
 * outer wait is `then`: nothing (the run ends on its decision), a second wait,
 * or a call whose child parks.
 */
const besideLate = (name: string, late: { nodes: Node[]; edges: Array<Record<string, unknown>> }, then: 'end' | 'wait' | 'call' | 'gate' = 'end') => {
    const second = then === 'wait' ? [WAIT('hold2')] : then === 'call' ? [call('hold2')] : then === 'gate' ? [node('hold2', 'gate', { key: 'resume' })] : [];
    return flow(name, [START, WAIT('outer_hold'), ...second, end('outer_done'), ...late.nodes], [
        edge('o1', 'start', 'outer_hold'),
        ...(second.length > 0 ? [edge('o2', 'outer_hold', 'hold2'), edge('o3', 'hold2', 'outer_done')] : [edge('o2', 'outer_hold', 'outer_done')]),
        ...late.edges,
    ]);
};

describe('[#38876] the late failure binds to the pause it watched (race arms, pinned with gates)', () => {
    const LEFT = 'had already left that pause';

    it.each(['wait', 'call'] as const)('RE-PARK on a %s: a decision moved the run to its next pause before the late refusal; the run stays parked there, intact, and completes', async (then) => {
        const { engine, store, open, errorLines } = rig();
        engine.registerFlow(HOLD.name, HOLD);
        const shape = besideLate(`deal_repark_${then}`, LATE_SEQUENTIAL, then);
        engine.registerFlow(shape.name, shape);
        const answer: any = await engine.execute(shape.name, {} as any);
        expect(answer.status).toBe('paused');
        expect(await engine.resume(answer.runId, {} as any), 'the decision on the outer wait').toMatchObject({ success: true, status: 'paused' });
        const reparked = await store.load(answer.runId);
        expect(reparked?.nodeId).toBe('hold2');
        const secondChild = then === 'call' ? reparked?.correlation?.slice('subflow:'.length) : undefined;
        open('late');
        expect(await until(() => errorLines().some((m) => m.includes(LEFT))), 'the late refusal was judged and said').toBe(true);
        expect((await store.load(answer.runId))?.nodeId, 'left parked at its new pause').toBe('hold2');
        expect((await engine.getRun(answer.runId))?.status).toBe('paused');
        if (secondChild !== undefined) expect(await store.load(secondChild), 'the child its new pause parked is untouched').not.toBeNull();
        expect(errorLines().some((m) => m.includes('is now FAILED')), 'nothing was failed').toBe(false);
        expect(await engine.resume(answer.runId, {} as any), 'its next decision ends it').toMatchObject({ success: true });
        expect((await engine.getRun(answer.runId))?.status).toBe('completed');
    });

    it('RESUME WINS: the run completes on its decision before the late branch suspends; it stays completed and the late child is cancelled', async () => {
        const { engine, open, errorLines } = rig();
        engine.registerFlow(HOLD.name, HOLD);
        const shape = besideLate('deal_resume_wins', lateCall('sub_late'));
        engine.registerFlow(shape.name, shape);
        const answer: any = await engine.execute(shape.name, {} as any);
        expect(answer.status).toBe('paused');
        expect(await engine.resume(answer.runId, {} as any)).toMatchObject({ success: true });
        expect((await engine.getRun(answer.runId))?.status).toBe('completed');
        open('sub_late');
        expect(await until(() => errorLines().some((m) => m.includes(LEFT) && m.includes('the child run that branch parked was cancelled')))).toBe(true);
        expect((await engine.getRun(answer.runId))?.status).toBe('completed');
        expect(await parkedAfterSettling(engine), 'the late child is not left parked').toEqual([]);
    });

    it('TWO late branches: the first fails the run, the second\'s child is cancelled as it parks; one failed record, one line', async () => {
        const { engine, open, errorLines } = rig();
        engine.registerFlow(HOLD.name, HOLD);
        const a = lateCall('sub_a'), b = lateCall('sub_b');
        const shape = besideLate('deal_two_late', { nodes: [...a.nodes, ...b.nodes], edges: [...a.edges, ...b.edges] });
        engine.registerFlow(shape.name, shape);
        const answer: any = await engine.execute(shape.name, {} as any);
        open('sub_a');
        const run = await settled(engine, answer);
        expect(run.status).toBe('failed');
        expect(run.error).toContain("node 'outer_hold', node 'sub_a' (sub-flow 'deal_hold')");
        open('sub_b');
        expect(await parkedAfterSettling(engine), 'both late children are cancelled').toEqual([]);
        expect(errorLines().filter((m) => m.includes('is now FAILED')), 'said once').toHaveLength(1);
        expect((await engine.getRun(answer.runId))?.status).toBe('failed');
    });

    it('the FIRST late suspension acts: a sibling that never settles does not hold the failure back', async () => {
        const { engine, open, release } = rig();
        engine.registerFlow(HOLD.name, HOLD);
        const a = lateCall('sub_a');
        const shape = besideLate('deal_first_acts', {
            nodes: [...a.nodes, node('stall', 'stuck'), end('s_done')],
            edges: [...a.edges, edge('s0', 'start', 'stall'), edge('s1', 'stall', 's_done')],
        });
        engine.registerFlow(shape.name, shape);
        const answer: any = await engine.execute(shape.name, {} as any);
        expect(answer.status).toBe('paused');
        open('sub_a');
        const run = await settled(engine, answer);
        expect(run.status, 'failed while `stall` is still running').toBe('failed');
        expect(await parkedAfterSettling(engine)).toEqual([]);
        release();
    });

    it('NO STORE (no claim to take): while a resume of the run holds the in-process gate the watch waits; let go at the same pause, it fails the run', async () => {
        const { engine, open, errorLines } = rig({ store: null });
        engine.registerFlow(HOLD.name, HOLD);
        const shape = besideLate('deal_no_store_gate', lateCall('sub_late'));
        engine.registerFlow(shape.name, shape);
        const answer: any = await engine.execute(shape.name, {} as any);
        expect(answer.status).toBe('paused');
        const gate = (engine as any).suspension.resuming as { add(id: string): unknown; delete(id: string): unknown };
        gate.add(answer.runId); // what `resume` holds from its first line to its last
        open('sub_late');
        await tick(80);
        expect((await engine.getRun(answer.runId))?.status, 'the watch did not act inside the gate').toBe('paused');
        expect(errorLines().some((m) => m.includes('is now FAILED'))).toBe(false);
        gate.delete(answer.runId); // that resume was refused before it consumed anything
        const run = await settled(engine, answer);
        expect(run.status, 'then it judged the pause it watched, still in place').toBe('failed');
        expect(await engine.hasSuspendedRun(answer.runId)).toBe(false);
    });

    it('NO STORE: a resume in flight when the late branch suspends finishes the run, and the watch leaves it alone', async () => {
        const { engine, open, errorLines } = rig({ store: null });
        engine.registerFlow(HOLD.name, HOLD);
        const shape = besideLate('deal_no_store', lateCall('sub_late'), 'gate');
        engine.registerFlow(shape.name, shape);
        const answer: any = await engine.execute(shape.name, {} as any);
        expect(answer.status).toBe('paused');
        const resumed = engine.resume(answer.runId, {} as any); // runs into `hold2`, a gate: the resume is in flight
        await tick(20);
        open('sub_late'); // the late branch suspends while the resume holds the run
        await tick(50);
        expect(errorLines().some((m) => m.includes('is now FAILED')), 'the watch did not act inside the resume').toBe(false);
        open('resume');
        expect(await resumed).toMatchObject({ success: true });
        expect(await until(() => errorLines().some((m) => m.includes(LEFT)))).toBe(true);
        expect((await engine.getRun(answer.runId))?.status).toBe('completed');
        expect(errorLines().some((m) => m.includes('is now FAILED')), 'never failed').toBe(false);
    });

    it('a child\'s bubble that meets the watch while its read of the run is out WAITS for it: the run has moved on, so the bubble completes it', async () => {
        const store = new HoldableStore();
        const { engine, open, errorLines } = rig({ store });
        engine.registerFlow(HOLD.name, HOLD);
        const shape = besideLate('deal_bubble_in_window', lateCall('sub_late'), 'call');
        engine.registerFlow(shape.name, shape);
        const answer: any = await engine.execute(shape.name, {} as any);
        expect(answer.status).toBe('paused');
        expect(await engine.resume(answer.runId, {} as any), 'the decision on the outer wait').toMatchObject({ success: true, status: 'paused' });
        const reparked = await store.load(answer.runId);
        expect(reparked?.nodeId, 'parked again, on the call `hold2`').toBe('hold2');
        const child = String(reparked?.correlation).slice('subflow:'.length);
        const read = store.holdNextLoad(answer.runId);
        open('sub_late');
        await read.reached; // the watch holds the run's gate, its read of the run is out
        const decided = engine.resume(child, {} as any); // the child completes and bubbles to the parent
        await tick(50);
        read.release();
        expect(await decided).toMatchObject({ success: true });
        expect(await until(() => errorLines().some((m) => m.includes(LEFT))), 'the watch left the run alone').toBe(true);
        const run = await settled(engine, answer);
        expect(run.status, 'the bubble was not refused: the parent completed on its completed child').toBe('completed');
        expect(errorLines().some((m) => m.includes('is now FAILED'))).toBe(false);
        expect(await parkedAfterSettling(engine), 'nothing parked, the late child cancelled').toEqual([]);
    });

    it('a resume that meets the watch while its read is out, at the pause the watch watched, is refused once the watch claims it: one actor', async () => {
        const store = new HoldableStore();
        const { engine, open } = rig({ store });
        engine.registerFlow(HOLD.name, HOLD);
        const shape = besideLate('deal_resume_in_window', lateCall('sub_late'));
        engine.registerFlow(shape.name, shape);
        const answer: any = await engine.execute(shape.name, {} as any);
        expect(answer.status).toBe('paused');
        const read = store.holdNextLoad(answer.runId);
        open('sub_late');
        await read.reached;
        const resumed = (engine as any).resumeInternal(answer.runId, {}, false); // past the public door's own read
        await tick(50);
        read.release();
        expect(await resumed).toMatchObject({ success: false, code: 'RESUME_IN_PROGRESS' });
        const run = await settled(engine, answer);
        expect(run.status, 'the watch failed it where it waited').toBe('failed');
        expect(await parkedAfterSettling(engine)).toEqual([]);
    });
});

/** Holds one `load` of a run until the case lets it go: a remote store's round trip, in flight. */
class HoldableStore extends InMemorySuspendedRunStore {
    private held: { runId: string; reached: () => void; open: Promise<void> } | undefined;
    holdNextLoad(runId: string): { reached: Promise<void>; release: () => void } {
        let reached!: () => void;
        let release!: () => void;
        const reachedP = new Promise<void>((r) => { reached = r; });
        const open = new Promise<void>((r) => { release = r; });
        this.held = { runId, reached, open };
        return { reached: reachedP, release };
    }
    override async load(runId: string) {
        const held = this.held;
        if (held !== undefined && held.runId === runId) {
            this.held = undefined;
            held.reached();
            await held.open;
        }
        return super.load(runId);
    }
}

/** Delays a store's round trips: `save` for the runs `slowSave` picks, every `load` by `loadMs`. */
class LatentStore extends InMemorySuspendedRunStore {
    onSaveStart: (run: { runId: string; flowName: string }) => void = () => {};
    constructor(private readonly delays: { save: (flowName: string) => number; load: () => number }) {
        super();
    }
    override async save(run: Parameters<InMemorySuspendedRunStore['save']>[0]): Promise<void> {
        this.onSaveStart(run);
        await new Promise((r) => setTimeout(r, this.delays.save(run.flowName)));
        return super.save(run);
    }
    override async load(runId: string) {
        await new Promise((r) => setTimeout(r, this.delays.load()));
        return super.load(runId);
    }
}

describe('[#38876] a parent whose own pause is not stored yet when the late failure reaches it', () => {
    const CHILD = besideLate('deal_late_child', LATE_SEQUENTIAL);
    const callerOf = (name: string, callee: string) => flow(name, [START, call('run_child', callee), end('done')], [
        edge('p1', 'start', 'run_child'), edge('p2', 'run_child', 'done'),
    ]);

    it.each([
        ['the parent', ['deal_late_parent'], 'deal_late_parent'],
        ['the grandparent (the walk fails the parent, the grandparent fails itself)', ['deal_late_mid', 'deal_late_top'], 'deal_late_top'],
    ] as const)('save 60 ms, read 2 ms, the late refusal released as %s starts saving: every ancestor ends failed, nothing parked', async (_who, chain, slow) => {
        const store = new LatentStore({ save: (flowName) => (flowName === slow ? 60 : 0), load: () => 2 });
        const { engine, open } = rig({ store });
        engine.registerFlow(HOLD.name, HOLD);
        engine.registerFlow(CHILD.name, CHILD);
        let callee = CHILD.name;
        for (const name of chain) {
            engine.registerFlow(name, callerOf(name, callee));
            callee = name;
        }
        store.onSaveStart = (run) => { if (run.flowName === slow) open('late'); };
        const answer: any = await engine.execute(slow, {} as any);
        expect(answer.status, 'the whole chain parked first').toBe('paused');
        const run = await settled(engine, answer);
        expect(run.status).toBe('failed');
        expect(run.error).toContain('subflow descendant failed: durable pause before a later branch');
        expect(await parkedAfterSettling(engine), 'no ancestor left parked on a failed child').toEqual([]);
    });

    it('ObjectStore-shaped latency (save = two round trips, load = one, each 1-6 ms), 40 trials: no parent is left parked', async () => {
        let seed = 38876;
        const roundTrip = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return 1 + (seed % 6); };
        const SHORT = besideLate('deal_short_child', {
            nodes: [node('x1'), call('sub'), node('s_sync'), end('ok'), end('synced')],
            edges: [
                edge('l0', 'start', 'x1'),
                edge('c1', 'x1', 'sub', { condition: 'true' }), edge('c2', 'x1', 's_sync', { condition: 'true' }),
                edge('c3', 'sub', 'ok'), edge('c4', 's_sync', 'synced'),
            ],
        });
        const stranded: string[] = [];
        for (let trial = 0; trial < 40; trial++) {
            const store = new LatentStore({ save: () => roundTrip() + roundTrip(), load: roundTrip });
            const { engine } = rig({ store });
            engine.registerFlow(HOLD.name, HOLD);
            engine.registerFlow(SHORT.name, SHORT);
            engine.registerFlow('deal_short_parent', callerOf('deal_short_parent', SHORT.name));
            const run = await settled(engine, await engine.execute('deal_short_parent', {} as any));
            if (run.status !== 'failed' || (await parkedAfterSettling(engine)).length > 0) stranded.push(`trial ${trial}: ${run.status}`);
        }
        expect(stranded).toEqual([]);
    }, 30_000);
});

describe('[#38876] the watch says what happened, and nothing it does escapes it', () => {
    it('a history sink whose terminal write throws: the run is still failed, the late child cancelled, the write failure said', async () => {
        class ThrowingSink extends InMemorySuspendedRunStore {
            override recordTerminal(record: Parameters<InMemorySuspendedRunStore['recordTerminal']>[0]): Promise<void> {
                if (record.status === 'failed') throw new Error('history sink down');
                return super.recordTerminal(record);
            }
        }
        const { engine, open, errorLines } = rig({ store: new ThrowingSink() });
        engine.registerFlow(HOLD.name, HOLD);
        const shape = besideLate('deal_sink_throws', lateCall('sub_late'));
        engine.registerFlow(shape.name, shape);
        const answer: any = await engine.execute(shape.name, {} as any);
        expect(answer.status).toBe('paused');
        open('sub_late');
        expect(await until(() => errorLines().some((m) => m.includes('is now FAILED')))).toBe(true);
        expect(errorLines().some((m) => m.includes("recording its terminal 'failed' history threw"))).toBe(true);
        expect(await engine.hasSuspendedRun(answer.runId), 'the pause is consumed').toBe(false);
        expect(await parkedAfterSettling(engine), 'the late child is cancelled').toEqual([]);
    });

    it('a history sink that throws on the PARENT\'s terminal write only, the parent read by the walk: the late child is still cancelled, and both are said', async () => {
        class ParentSinkThrows extends InMemorySuspendedRunStore {
            override recordTerminal(record: Parameters<InMemorySuspendedRunStore['recordTerminal']>[0]): Promise<void> {
                if (record.status === 'failed' && record.flowName === 'deal_sink_parent') throw new Error('history sink down');
                return super.recordTerminal(record);
            }
        }
        const { engine, open, errorLines } = rig({ store: new ParentSinkThrows() });
        engine.registerFlow(HOLD.name, HOLD);
        const child = besideLate('deal_sink_child', lateCall('sub_late'));
        engine.registerFlow(child.name, child);
        engine.registerFlow('deal_sink_parent', flow('deal_sink_parent', [START, call('run_child', child.name), end('done')], [
            edge('p1', 'start', 'run_child'), edge('p2', 'run_child', 'done'),
        ]));
        const answer: any = await engine.execute('deal_sink_parent', {} as any);
        expect(answer.status).toBe('paused');
        open('sub_late');
        expect(await until(() => errorLines().some((m) => m.includes('is now FAILED')))).toBe(true);
        expect(errorLines().some((m) => m.includes('failing a run that waits on it as a subflow threw'))).toBe(true);
        let parked: string[] = [];
        for (let i = 0; i < 300; i++) {
            parked = (await engine.listSuspendedRunsDurable()).map((r) => r.flowName).filter((n) => n === HOLD.name);
            if (parked.length === 0) break;
            await tick();
        }
        expect(parked, 'the child run the late branch parked is cancelled').toEqual([]);
    });

    it.each(['load', 'claim'] as const)('a store whose %s fails after the pause: the line says the run may still read paused, never that a decision moved it', async (fault) => {
        class FaultyStore extends InMemorySuspendedRunStore {
            failing = false;
            override async load(runId: string) {
                if (this.failing && fault === 'load') throw new Error('store down');
                return super.load(runId);
            }
            override async claimSuspension(...a: Parameters<InMemorySuspendedRunStore['claimSuspension']>) {
                if (this.failing && fault === 'claim') throw new Error('store down');
                return super.claimSuspension(...a);
            }
        }
        const store = new FaultyStore();
        const { engine, open, errorLines } = rig({ store });
        engine.registerFlow(HOLD.name, HOLD);
        const shape = besideLate(`deal_store_${fault}`, LATE_SEQUENTIAL);
        engine.registerFlow(shape.name, shape);
        const answer: any = await engine.execute(shape.name, {} as any);
        expect(answer.status).toBe('paused');
        store.failing = true;
        open('late');
        const said = fault === 'load' ? 'the suspended-run store could not be read' : 'did not answer the claim';
        expect(await until(() => errorLines().some((m) => m.includes(`run '${answer.runId}' had to be failed`) && m.includes(said)))).toBe(true);
        await tick(50);
        expect(errorLines().some((m) => m.includes(`run '${answer.runId}' parked at node`)), 'no line says a decision moved it').toBe(false);
        expect(errorLines().some((m) => m.includes('is now FAILED'))).toBe(false);
        store.failing = false;
        expect((await store.load(answer.runId))?.nodeId, 'still parked where it was').toBe('outer_hold');
    });
});

/**
 * [#39465] A suspension a refusal drops before the run stored it is released
 * to the node that raised it, reason `failed`, as a stored pause the run gives
 * up is released by the engine's consumption choke point: the approval node
 * closes its request on that release (`plugin-approvals`'s
 * `engine-ended-run-closes-request-39032.integration.test.ts` drives the real
 * one). Measured before: the late `pause` beside a stored `subflow` pause
 * was never released, so an approval in its place left its request pending.
 */
describe('[#39465] a suspension a refusal drops unstored is released to the node that raised it', () => {
    type Release = { runId: string; flowName: string; nodeId: string; correlation?: string; reason: string };
    /** `pause` suspends after `config.ms` with the correlation `config.key`; every release it is handed is kept. */
    const pausing = () => {
        const r = rig();
        const releases: Release[] = [];
        r.engine.registerNodeExecutor({
            type: 'pause',
            descriptor: defineActionDescriptor({ type: 'pause', version: '1.0.0', name: 'Pause', supportsPause: true, resumeAuthority: 'any' }),
            async execute(n: { config?: { ms?: number; key?: string } }) {
                if (n.config?.ms) await new Promise((res) => setTimeout(res, n.config!.ms));
                return { success: true, suspend: true, correlation: String(n.config?.key) };
            },
            onSuspensionReleased(release: Release) {
                releases.push(release);
            },
        } as any);
        r.engine.registerNodeExecutor({
            type: 'boom',
            descriptor: defineActionDescriptor({ type: 'boom', version: '1.0.0', name: 'Boom' }),
            async execute() {
                throw new Error('boom');
            },
        } as any);
        r.engine.registerFlow(HOLD.name, HOLD);
        return { ...r, releases };
    };
    const pause = (id: string, key: string, ms = 0): Node => node(id, 'pause', { key, ms });
    /** The id of the one run of `flowName`, which a failed answer does not carry; asserted `failed`. */
    const failedRunOf = async (engine: AutomationEngine, flowName: string): Promise<string> => {
        const runs = await engine.listRuns(flowName);
        expect(runs.map((r) => r.status), `the runs of '${flowName}'`).toEqual(['failed']);
        return runs[0]!.id;
    };
    /** The releases once `count` have arrived and nothing more did for a while (3 s at most). */
    const releasesOf = async (releases: Release[], count: number) => {
        for (let i = 0; i < 300 && releases.length < count; i++) await tick();
        await tick(60);
        return releases;
    };

    it('LATE, the measured shape: a pause arriving after the run stored its `subflow` pause is released when the run fails', async () => {
        const { engine, releases } = pausing();
        const shape = flow('drop_late', [START, pause('a_pause', 'req_late', 40), call('sub'), end('a_done'), end('sub_done')], [
            edge('l1', 'start', 'a_pause'), edge('l2', 'start', 'sub'), edge('l3', 'a_pause', 'a_done'), edge('l4', 'sub', 'sub_done'),
        ]);
        engine.registerFlow(shape.name, shape);
        const answer: any = await engine.execute(shape.name, {} as any);
        expect(answer.status, 'the `subflow` pause was stored first').toBe('paused');
        expect((await settled(engine, answer)).status).toBe('failed');
        expect(await releasesOf(releases, 1)).toEqual([
            { runId: answer.runId, flowName: 'drop_late', nodeId: 'a_pause', correlation: 'req_late', reason: 'failed' },
        ]);
        expect(await parkedAfterSettling(engine)).toEqual([]);
    });

    it('CONTROL, stored first: the pause the run stored is released once, by the consumption choke point, never again at the drop', async () => {
        const { engine, releases } = pausing();
        const shape = flow('drop_stored', [START, pause('a_pause', 'req_stored'), node('slow', 'delay'), call('sub'), end('a_done'), end('sub_done')], [
            edge('s1', 'start', 'a_pause'), edge('s2', 'start', 'slow'), edge('s3', 'slow', 'sub'),
            edge('s4', 'a_pause', 'a_done'), edge('s5', 'sub', 'sub_done'),
        ]);
        engine.registerFlow(shape.name, shape);
        const answer: any = await engine.execute(shape.name, {} as any);
        expect(answer.status, 'the `pause` was stored first').toBe('paused');
        expect((await settled(engine, answer)).status).toBe('failed');
        expect(await releasesOf(releases, 1)).toEqual([
            { runId: answer.runId, flowName: 'drop_stored', nodeId: 'a_pause', correlation: 'req_stored', reason: 'failed' },
        ]);
    });

    it('SEQUENTIAL, at once: a pause before a later true sibling is released as the run fails, nothing stored', async () => {
        const { engine, releases } = pausing();
        const shape = flow('drop_sequential', [START, node('x1'), pause('a_pause', 'req_seq'), node('s_sync'), end('ok'), end('synced')], [
            edge('q0', 'start', 'x1'),
            edge('q1', 'x1', 'a_pause', { condition: 'true' }),
            edge('q2', 'x1', 's_sync', { condition: 'true' }),
            edge('q3', 'a_pause', 'ok'), edge('q4', 's_sync', 'synced'),
        ]);
        engine.registerFlow(shape.name, shape);
        const result: any = await engine.execute(shape.name, {} as any);
        expect(result).toMatchObject({ success: false, status: 'failed' });
        expect(result.error).toContain("durable pause before a later branch: node 'x1' took edge 'q1'");
        expect(await releasesOf(releases, 1)).toEqual([
            { runId: await failedRunOf(engine, 'drop_sequential'), flowName: 'drop_sequential', nodeId: 'a_pause', correlation: 'req_seq', reason: 'failed' },
        ]);
    });

    it('REGION: a pause inside a `loop` body is released as the region refusal fails the run', async () => {
        const { engine, releases } = pausing();
        const shape = flow('drop_region', [
            START, node('box', 'loop', { collection: [1], iteratorVariable: 'item', body: { nodes: [pause('b_pause', 'req_region')], edges: [] } }), end('done'),
        ], [edge('r1', 'start', 'box'), edge('r2', 'box', 'done')]);
        engine.registerFlow(shape.name, shape);
        const result: any = await engine.execute(shape.name, {} as any);
        expect(result.success).toBe(false);
        expect(result.error).toContain("durable pause inside a structured region: node 'b_pause'");
        expect(await releasesOf(releases, 1)).toEqual([
            { runId: await failedRunOf(engine, 'drop_region'), flowName: 'drop_region', nodeId: 'b_pause', correlation: 'req_region', reason: 'failed' },
        ]);
    });

    it('AFTER A FAILURE: a pause arriving after a sibling failed the run is released as it arrives', async () => {
        const { engine, releases } = pausing();
        const shape = flow('drop_after_failure', [START, node('fail', 'boom'), pause('a_pause', 'req_after', 40), end('a_done')], [
            edge('a1', 'start', 'fail'), edge('a2', 'start', 'a_pause'), edge('a3', 'a_pause', 'a_done'),
        ]);
        engine.registerFlow(shape.name, shape);
        const result: any = await engine.execute(shape.name, {} as any);
        expect(result.success, 'the failure answered for the fan-out').toBe(false);
        expect(await releasesOf(releases, 1)).toEqual([
            { runId: await failedRunOf(engine, 'drop_after_failure'), flowName: 'drop_after_failure', nodeId: 'a_pause', correlation: 'req_after', reason: 'failed' },
        ]);
    });
});
