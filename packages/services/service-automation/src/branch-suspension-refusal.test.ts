// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [#38876] The branch refusal (`branch-suspension-refusal.ts`): a branch whose
// `subflow` / `map` child parks, where the run cannot park, fails the run.
// The approval-backed reproductions live with the approval service
// (`plugin-approvals/src/flow-route.integration.test.ts`); these pin the
// engine half on a timer child: the refusal's fields, what it leaves in the
// suspended-run store, and the boundary with the region refusal — inside a
// region body the region rule names the fault, and a `try_catch` around it
// does not turn the run green.

import { describe, it, expect, vi } from 'vitest';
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
    engine.setSuspendedRunStore(new InMemorySuspendedRunStore());
    const ctx = { logger, getService: () => undefined } as any;
    for (const register of [
        registerSubflowNode, registerMapNode, registerLoopNode, registerParallelNode,
        registerTryCatchNode, registerWaitNode, registerLogicNodes,
    ]) {
        (register as (e: AutomationEngine, c: unknown) => void)(engine, ctx);
    }
    return { engine, logger };
}

type Node = Record<string, unknown>;
const START: Node = { id: 'start', type: 'start', label: 'Start' };
const node = (id: string, type = 'assignment', config: Record<string, unknown> = {}): Node => ({ id, type, label: id, config });
const end = (id: string): Node => ({ id, type: 'end', label: id });
const call = (id: string, flowName = 'deal_hold', type: 'subflow' | 'map' = 'subflow'): Node =>
    node(id, type, { flowName, ...(type === 'map' ? { collection: [1] } : {}) });
const edge = (id: string, source: string, target: string, extra: Record<string, unknown> = {}) => ({ id, source, target, ...extra });

/** A child that parks on a one-hour timer. */
const HOLD = {
    name: 'deal_hold', label: 'Hold', type: 'autolaunched',
    nodes: [START, { id: 'hold', type: 'wait', label: 'Hold', waitEventConfig: { eventType: 'timer', timerDuration: 'PT1H' } }, end('done')],
    edges: [edge('h1', 'start', 'hold'), edge('h2', 'hold', 'done')],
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

describe('[#38876] the branch refusal on the engine', () => {
    it('CONCURRENT: two calls whose child parks fail the run with the named refusal, and both children are cancelled', async () => {
        const { engine } = rig();
        engine.registerFlow(HOLD.name, HOLD);
        engine.registerFlow(FAN_OUT.name, FAN_OUT);
        const result: any = await engine.execute(FAN_OUT.name, {} as any);
        expect(result).toMatchObject({ success: false, status: 'failed' });
        expect(result.error).toContain("durable pause on concurrent branches: node 'start'");
        expect(result.error).toContain("node 'sub_a' (sub-flow 'deal_hold')");
        expect(result.error).toContain("node 'sub_b' (sub-flow 'deal_hold')");
        expect(await engine.listSuspendedRunsDurable(), 'nothing is left parked').toEqual([]);
    });

    it('SEQUENTIAL: a call whose child parks before a later true sibling fails the run, and the sibling never runs', async () => {
        const { engine } = rig();
        engine.registerFlow(HOLD.name, HOLD);
        engine.registerFlow(SEQUENTIAL.name, SEQUENTIAL);
        const result: any = await engine.execute(SEQUENTIAL.name, {} as any);
        expect(result).toMatchObject({ success: false, status: 'failed' });
        expect(result.error).toContain("durable pause before a later branch: node 'x1' took edge 'c1' ('x1' → 'sub')");
        expect(result.error).toContain("edge 'c2' ('x1' → 's_sync')");
        expect(await engine.listSuspendedRunsDurable()).toEqual([]);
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
        expect(await engine.listSuspendedRunsDurable(), 'both children are cancelled').toEqual([]);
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
        const run = await engine.getRun(result.runId);
        expect(run?.steps.filter((s) => s.status === 'success').map((s) => s.nodeId), 'the synchronous branch ran before the run answered')
            .toEqual(expect.arrayContaining(['s_sync', 'sub_a']));
    });
});
