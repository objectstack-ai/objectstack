// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [#38876] The arming gate's branch half: a top-level `subflow` / `map` call
// whose child flow can suspend, on a branch that loses work when it parks.
//
// A run parks at one place and resumes from it, never back at the node that
// branched. So a fan-out whose two branches each reach a pause, or an earlier
// conditioned / `isDefault` branch that pauses while the traversal still has
// an edge to take, loses work; the run-time door (`branch-suspension-
// refusal.ts`) fails such a run, after its requests opened. The flow parse
// refuses those shapes for the node types that always park, and cannot see a
// call (ruling D). The engine holds the child, so it asks the spec's same two
// readings with a call whose child can suspend counted as a pausing node, and
// declines to arm the flow (maintainer ruling 「38876 选 A」, record
// 7336647907), with its own `unboundCause`, `suspending_subflow_on_branch`.
//
// Everything here goes through `registerFlow` and the trigger's activation on
// the real engine.

import { describe, it, expect, vi } from 'vitest';
import { AutomationEngine } from './engine.js';
import type { FlowTrigger, FlowTriggerBinding } from './engine.js';
import { InMemoryFlowActivationStore } from './flow-activation-store.js';
import {
    registerSubflowNode,
    registerMapNode,
    registerLoopNode,
    registerWaitNode,
    registerLogicNodes,
} from './builtin/index.js';
import type { AutomationContext } from '@objectstack/spec/contracts';
import { withLoaderSetFromPull } from './loader-set.test-support.js';

function createTestLogger(): any {
    const l: any = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
    l.child = () => l;
    return l;
}

const declineWarnings = (logger: any, caller: string): string[] =>
    logger.warn.mock.calls
        .map((c: unknown[]) => String(c[0]))
        .filter((m: string) => m.includes(`Flow '${caller}'`) && m.includes('NOT armed'));

function rig() {
    const logger = createTestLogger();
    const engine = withLoaderSetFromPull(new AutomationEngine(logger));
    engine.setFlowActivationStore(new InMemoryFlowActivationStore());
    const ctx = { logger: createTestLogger(), getService: () => undefined } as any;
    for (const register of [registerSubflowNode, registerMapNode, registerLoopNode, registerWaitNode, registerLogicNodes]) {
        (register as (e: AutomationEngine, c: unknown) => void)(engine, ctx);
    }
    const bound = new Set<string>();
    const trigger: FlowTrigger = {
        type: 'record_change',
        start(binding: FlowTriggerBinding, _cb: (c: AutomationContext) => Promise<void>) {
            bound.add(binding.flowName);
        },
        stop(flowName: string) {
            bound.delete(flowName);
        },
    };
    engine.registerTrigger(trigger);
    return { engine, logger, isBound: (n: string) => bound.has(n) };
}

const stateOf = (engine: AutomationEngine, name: string) =>
    engine.getFlowRuntimeStates().find((s) => s.name === name);

type Node = Record<string, unknown>;
type Edge = [string, string, Record<string, unknown>?];

const START_TRIGGERED: Node = { id: 'start', type: 'start', label: 'Start', config: { objectName: 'lead', triggerType: 'record-after-create' } };
const START_PLAIN: Node = { id: 'start', type: 'start', label: 'Start', config: {} };
const end = (id: string): Node => ({ id, type: 'end', label: id });
const step = (id: string): Node => ({ id, type: 'assignment', label: id, config: {} });
const wait = (id: string): Node => ({ id, type: 'wait', label: id, waitEventConfig: { eventType: 'timer', timerDuration: 'PT1H' } });
const call = (id: string, flowName: string, type: 'subflow' | 'map' = 'subflow'): Node => ({
    id, type, label: id, config: { flowName, ...(type === 'map' ? { collection: [1] } : {}) },
});

function flow(name: string, nodes: Node[], edges: Edge[], triggered = true) {
    return {
        name, label: name, type: 'autolaunched',
        nodes: [triggered ? START_TRIGGERED : START_PLAIN, ...nodes],
        edges: edges.map(([source, target, extra], i) => ({ id: `e${i}`, source, target, ...(extra ?? {}) })),
    };
}

/** A child flow that suspends at its `wait` node `child_hold`. */
const pausingChild = (name: string) => flow(name, [wait('child_hold'), end('done')], [['start', 'child_hold'], ['child_hold', 'done']], false);
/** A child flow that runs straight through. */
const plainChild = (name: string) => flow(name, [step('work'), end('done')], [['start', 'work'], ['work', 'done']], false);

/** Fan-out: one branch waits on its own, the other calls `child`. */
const concurrentCaller = (name: string, child: string, type: 'subflow' | 'map' = 'subflow') =>
    flow(name, [wait('own_hold'), call('sub', child, type), end('ok'), end('ok2')], [
        ['start', 'own_hold'], ['start', 'sub'], ['own_hold', 'ok'], ['sub', 'ok2'],
    ]);
/** Sequential: `x1` takes the call's branch before a later edge. */
const sequentialCaller = (name: string, child: string, firstEdge: Record<string, unknown>, laterEdge: Record<string, unknown>) =>
    flow(name, [step('x1'), call('sub', child), step('s_after'), end('ok'), end('ok2')], [
        ['start', 'x1'], ['x1', 'sub', firstEdge], ['x1', 's_after', laterEdge], ['sub', 'ok'], ['s_after', 'ok2'],
    ]);

describe('the arming gate declines a call whose child can suspend, on a branch that loses work when it parks (#38876)', () => {
    it.each(['subflow', 'map'] as const)('a fan-out beside another pausing branch, through a `%s` call: registered, not armed, naming the fork, the call and the pause', async (type) => {
        const { engine, logger, isBound } = rig();
        engine.registerFlow('deal_review', pausingChild('deal_review'));
        engine.registerFlow('deal_submit', concurrentCaller('deal_submit', 'deal_review', type));

        expect(await engine.getFlow('deal_submit'), 'the caller is still registered').not.toBeNull();
        expect(isBound('deal_submit')).toBe(false);
        const row = stateOf(engine, 'deal_submit');
        expect(row).toMatchObject({ enabled: true, bound: false, unboundCause: 'suspending_subflow_on_branch' });
        expect(row?.reason).toContain("its node 'start' fans out");
        expect(row?.reason).toContain(`\`${type}\` node 'sub' calls child flow 'deal_review', which can suspend the run at \`wait\` node 'child_hold'`);
        expect(declineWarnings(logger, 'deal_submit')).toHaveLength(1);
    });

    it('two concurrent calls, each to a child that can suspend', () => {
        const { engine, isBound } = rig();
        engine.registerFlow('ask_a', pausingChild('ask_a'));
        engine.registerFlow('ask_b', pausingChild('ask_b'));
        engine.registerFlow('deal_submit', flow('deal_submit', [call('sub_a', 'ask_a'), call('sub_b', 'ask_b')], [
            ['start', 'sub_a'], ['start', 'sub_b'],
        ]));
        expect(isBound('deal_submit')).toBe(false);
        expect(stateOf(engine, 'deal_submit')?.unboundCause).toBe('suspending_subflow_on_branch');
    });

    it.each([
        ['an earlier conditioned edge before a later conditioned one', { condition: 'true' }, { condition: 'true' }],
        ['an `isDefault` edge before an unconditional sibling', { isDefault: true }, {}],
        ['a conditioned edge before an unconditional sibling', { condition: 'true' }, {}],
    ])('sequential: %s into the call: not armed, naming the edge it leaves untaken', (_label, firstEdge, laterEdge) => {
        const { engine, logger, isBound } = rig();
        engine.registerFlow('deal_review', pausingChild('deal_review'));
        engine.registerFlow('deal_submit', sequentialCaller('deal_submit', 'deal_review', firstEdge, laterEdge));

        expect(isBound('deal_submit')).toBe(false);
        const row = stateOf(engine, 'deal_submit');
        expect(row).toMatchObject({ enabled: true, bound: false, unboundCause: 'suspending_subflow_on_branch' });
        expect(row?.reason).toContain("its node 'x1' takes edge 'e1' ('x1' → 'sub') before 'e2' ('x1' → 's_after')");
        expect(row?.reason).toContain('route them through a `decision`');
        expect(declineWarnings(logger, 'deal_submit')).toHaveLength(1);
    });

    // [#39237] The engine's sentence ends the way the parse's sequential sentence does, by the branching node.
    it.each([
        ['a first-match `decision`', {}, { condition: 'true' }, {}, 'where a sibling is the otherwise-branch, mark it `isDefault: true`'],
        ["an inclusive `decision`", { mode: 'inclusive' }, { condition: 'true' }, { condition: 'true' }, "delete `mode: 'inclusive'` on 'x1'"],
    ])('sequential under %s: the sentence names that node\'s move, not a `decision` to route through', (_label, config, firstEdge, laterEdge, move) => {
        const { engine, isBound } = rig();
        engine.registerFlow('deal_review', pausingChild('deal_review'));
        const caller = sequentialCaller('deal_submit', 'deal_review', firstEdge, laterEdge);
        caller.nodes = caller.nodes.map((n) => (n.id === 'x1' ? { id: 'x1', type: 'decision', label: 'x1', config } : n));
        engine.registerFlow('deal_submit', caller);

        expect(isBound('deal_submit')).toBe(false);
        const row = stateOf(engine, 'deal_submit');
        expect(row?.unboundCause).toBe('suspending_subflow_on_branch');
        expect(row?.reason).toContain(move);
        expect(row?.reason).not.toContain('route them through a `decision`');
    });

    it('a `decision` with conditions and no fallback edge, routing to the call and a pausing step: declined with the fix that keeps the routing', () => {
        const { engine, logger, isBound } = rig();
        engine.registerFlow('deal_review', pausingChild('deal_review'));
        const route = (fallback: boolean) => flow('deal_route', [
            { id: 'route', type: 'decision', label: 'Route', config: { conditions: [
                { label: 'big', expression: 'record.amount > 100' }, { label: 'small', expression: 'record.amount <= 100' },
            ] } },
            call('sub', 'deal_review'), wait('own_hold'), end('ok'), end('ok2'),
        ], [
            ['start', 'route'], ['route', 'sub', { label: 'big' }], ['route', 'own_hold', { label: 'small', ...(fallback ? { isDefault: true } : {}) }],
            ['sub', 'ok'], ['own_hold', 'ok2'],
        ]);
        engine.registerFlow('deal_route', route(false));
        expect(isBound('deal_route')).toBe(false);
        const row = stateOf(engine, 'deal_route');
        expect(row).toMatchObject({ enabled: true, bound: false, unboundCause: 'suspending_subflow_on_branch' });
        expect(row?.reason).toContain("its `decision` node 'route' declares conditions but no fallback edge");
        expect(row?.reason).toContain("Mark one of 'route''s branch edges isDefault: true");
        expect(row?.reason).not.toContain('Chain');
        expect(declineWarnings(logger, 'deal_route')).toHaveLength(1);

        // CONTROL: the same routing with its fallback edge marked arms (one branch is taken on every run).
        engine.registerFlow('deal_route', route(true));
        expect(isBound('deal_route')).toBe(true);
        expect(stateOf(engine, 'deal_route')?.unboundCause).toBeUndefined();
    });

    it('is asked again on every child registration: armed while the child is absent or runs through, declined while it suspends', () => {
        const { engine, isBound } = rig();
        engine.registerFlow('deal_submit', concurrentCaller('deal_submit', 'deal_review'));
        expect(isBound('deal_submit'), 'no child yet: nothing in hand can suspend').toBe(true);

        engine.registerFlow('deal_review', pausingChild('deal_review'));
        expect(isBound('deal_submit')).toBe(false);
        expect(stateOf(engine, 'deal_submit')?.unboundCause).toBe('suspending_subflow_on_branch');

        engine.registerFlow('deal_review', plainChild('deal_review'));
        expect(isBound('deal_submit')).toBe(true);
        expect(stateOf(engine, 'deal_submit')?.unboundCause).toBeUndefined();
    });

    it('reads where the child suspends through its own calls, a flow two calls away', () => {
        const { engine, isBound } = rig();
        engine.registerFlow('deal_ask', plainChild('deal_ask'));
        engine.registerFlow('deal_review', flow('deal_review', [call('inner', 'deal_ask')], [['start', 'inner']], false));
        engine.registerFlow('deal_submit', sequentialCaller('deal_submit', 'deal_review', { condition: 'true' }, { condition: 'true' }));
        expect(isBound('deal_submit')).toBe(true);

        engine.registerFlow('deal_ask', pausingChild('deal_ask'));
        expect(isBound('deal_submit')).toBe(false);
        expect(stateOf(engine, 'deal_submit')?.reason).toContain("at `wait` node 'child_hold' of 'deal_ask'");
    });

    it('a withdrawn caller takes its decline record with it', () => {
        const { engine } = rig();
        engine.registerFlow('deal_review', pausingChild('deal_review'));
        engine.registerFlow('deal_submit', concurrentCaller('deal_submit', 'deal_review'));
        expect(stateOf(engine, 'deal_submit')?.unboundCause).toBe('suspending_subflow_on_branch');
        engine.unregisterFlow('deal_submit');
        engine.registerFlow('deal_submit', flow('deal_submit', [call('sub', 'deal_review')], [['start', 'sub']]));
        expect(stateOf(engine, 'deal_submit')).toMatchObject({ bound: true });
        expect(stateOf(engine, 'deal_submit')?.unboundCause).toBeUndefined();
    });
});

describe('controls: what the branch half leaves armed, or leaves to another door (#38876)', () => {
    it('CONTROL: the same fan-out with no child registered arms (nothing in hand can suspend; the run-time door stays)', () => {
        const { engine, logger, isBound } = rig();
        engine.registerFlow('deal_submit', concurrentCaller('deal_submit', 'deal_review'));
        expect(isBound('deal_submit')).toBe(true);
        expect(declineWarnings(logger, 'deal_submit')).toEqual([]);
    });

    it('CONTROL: the same fan-out and sequential shapes whose child does not suspend arm', () => {
        const { engine, isBound } = rig();
        engine.registerFlow('deal_review', plainChild('deal_review'));
        engine.registerFlow('fan', concurrentCaller('fan', 'deal_review', 'map'));
        engine.registerFlow('seq', sequentialCaller('seq', 'deal_review', { condition: 'true' }, { condition: 'true' }));
        expect(isBound('fan')).toBe(true);
        expect(isBound('seq')).toBe(true);
    });

    it('CONTROL: one pausing call beside a synchronous branch, or taken last, arms (the run parks at one place, nothing after it)', () => {
        const { engine, isBound } = rig();
        engine.registerFlow('deal_review', pausingChild('deal_review'));
        engine.registerFlow('beside', flow('beside', [call('sub', 'deal_review'), step('s1')], [['start', 'sub'], ['start', 's1']]));
        engine.registerFlow('last', sequentialCaller('last', 'deal_review', { condition: 'true' }, { condition: 'true' }));
        // `last`'s call is the FIRST conditioned edge; swap it to the last.
        engine.registerFlow('last', flow('last', [step('x1'), step('s_after'), call('sub', 'deal_review')], [
            ['start', 'x1'], ['x1', 's_after', { condition: 'true' }], ['x1', 'sub', { condition: 'true' }],
        ]));
        expect(isBound('beside')).toBe(true);
        expect(isBound('last')).toBe(true);
    });

    it('CONTROL: a region-nested call to a suspending child keeps its region cause, also beside a branch the branch half would decline', () => {
        const { engine, isBound } = rig();
        engine.registerFlow('deal_review', pausingChild('deal_review'));
        const box: Node = {
            id: 'box', type: 'loop', label: 'Box',
            config: { collection: [1], iteratorVariable: 'item', body: { nodes: [call('inner', 'deal_review')], edges: [] } },
        };
        engine.registerFlow('deal_submit', flow('deal_submit', [box, wait('own_hold'), call('sub', 'deal_review')], [
            ['start', 'box'], ['box', 'own_hold'], ['box', 'sub'],
        ]));
        expect(isBound('deal_submit')).toBe(false);
        expect(stateOf(engine, 'deal_submit')?.unboundCause).toBe('suspending_subflow_in_region');
    });

    it('CONTROL: a shape the parse refuses (two always-pausing branches) is refused at registerFlow, never declined', async () => {
        const { engine, isBound } = rig();
        expect(() => engine.registerFlow('deal_submit', flow('deal_submit', [wait('a_hold'), wait('b_hold')], [
            ['start', 'a_hold'], ['start', 'b_hold'],
        ]))).toThrow(/fans out to concurrent branches that each reach a node that parks the run/);
        expect(await engine.getFlow('deal_submit')).toBeNull();
        expect(isBound('deal_submit')).toBe(false);
        expect(stateOf(engine, 'deal_submit')).toBeUndefined();
    });
});

/**
 * [Maintainer ruling 「B 往下查到底（推荐）」, record 7360068553] The branch half
 * reads down the call chain: a triggered flow whose top-level calls reach,
 * at any depth, a flow that holds the shape is declined, and the reason names
 * the flow that holds it and the calls that lead there. Measured before (this
 * card's fix round 2): such a parent armed; the concurrent shape answered
 * `paused` and failed the parent afterwards even with a `fault` edge on its
 * call node; the sequential one failed it at once, or routed through the
 * `fault` edge as a success. The region half stays one level deep.
 */
describe('the branch half reads down the call chain (#38876, ruling 7360068553)', () => {
    /** `f` as a reusable child: the same graph with a start that declares no trigger. */
    const asChild = (f: ReturnType<typeof flow>) => ({ ...f, nodes: f.nodes.map((n) => (n.id === 'start' ? START_PLAIN : n)) });
    /** A triggered parent whose one top-level call reaches `child` (optionally with a `fault` edge on that call). */
    const parent = (name: string, child: string, fault = false) =>
        flow(name, [call('call_c', child), end('ok'), ...(fault ? [end('handled')] : [])], [
            ['start', 'call_c'], ['call_c', 'ok'], ...(fault ? [['call_c', 'handled', { type: 'fault' }] as Edge] : []),
        ]);
    /** An untriggered flow whose one top-level call reaches `child`. */
    const relay = (name: string, child: string) => flow(name, [call('call_next', child), end('ok')], [['start', 'call_next'], ['call_next', 'ok']], false);

    it.each([false, true])('a child holding the CONCURRENT shape declines the triggered parent (fault edge on the call: %s), naming the child and the chain', (fault) => {
        const { engine, logger, isBound } = rig();
        engine.registerFlow('deal_review', pausingChild('deal_review'));
        engine.registerFlow('c_child', asChild(concurrentCaller('c_child', 'deal_review')));
        engine.registerFlow('p_parent', parent('p_parent', 'c_child', fault));

        expect(isBound('p_parent')).toBe(false);
        const row = stateOf(engine, 'p_parent');
        expect(row).toMatchObject({ enabled: true, bound: false, unboundCause: 'suspending_subflow_on_branch' });
        expect(row?.reason).toContain("the flow it calls, 'c_child' (reached through 'p_parent' → 'c_child'): its node 'start' fans out");
        expect(row?.reason).toContain("`subflow` node 'sub' calls child flow 'deal_review', which can suspend the run at `wait` node 'child_hold'");
        expect(declineWarnings(logger, 'p_parent')).toHaveLength(1);
        expect(declineWarnings(logger, 'p_parent')[0]).toContain("the branches of 'c_child' change");
    });

    it('a child holding the SEQUENTIAL shape declines the triggered parent', () => {
        const { engine, isBound } = rig();
        engine.registerFlow('deal_review', pausingChild('deal_review'));
        engine.registerFlow('c_child', asChild(sequentialCaller('c_child', 'deal_review', { condition: 'true' }, { condition: 'true' })));
        engine.registerFlow('p_parent', parent('p_parent', 'c_child'));

        expect(isBound('p_parent')).toBe(false);
        const row = stateOf(engine, 'p_parent');
        expect(row?.unboundCause).toBe('suspending_subflow_on_branch');
        expect(row?.reason).toContain("the flow it calls, 'c_child' (reached through 'p_parent' → 'c_child'): its node 'x1' takes edge 'e1' ('x1' → 'sub')");
    });

    it('depth three: the shape in a great-grandchild is found, the whole chain named', () => {
        const { engine, isBound } = rig();
        engine.registerFlow('deal_review', pausingChild('deal_review'));
        engine.registerFlow('d_deep', asChild(concurrentCaller('d_deep', 'deal_review')));
        engine.registerFlow('c_mid', relay('c_mid', 'd_deep'));
        engine.registerFlow('p_parent', parent('p_parent', 'c_mid'));

        expect(isBound('p_parent')).toBe(false);
        expect(stateOf(engine, 'p_parent')?.reason).toContain("the flow it calls, 'd_deep' (reached through 'p_parent' → 'c_mid' → 'd_deep')");
    });

    it('is asked again when the GRANDCHILD changes: armed, declined, armed again', () => {
        const { engine, isBound } = rig();
        engine.registerFlow('c_child', asChild(concurrentCaller('c_child', 'deal_review')));
        engine.registerFlow('p_parent', parent('p_parent', 'c_child'));
        expect(isBound('p_parent'), 'no grandchild yet: the child holds one pausing branch').toBe(true);

        engine.registerFlow('deal_review', pausingChild('deal_review'));
        expect(isBound('p_parent')).toBe(false);
        expect(stateOf(engine, 'p_parent')?.unboundCause).toBe('suspending_subflow_on_branch');

        engine.registerFlow('deal_review', plainChild('deal_review'));
        expect(isBound('p_parent')).toBe(true);
        expect(stateOf(engine, 'p_parent')?.unboundCause).toBeUndefined();
    });

    it('is asked again when the CHILD changes: armed, declined, armed again', () => {
        const { engine, isBound } = rig();
        engine.registerFlow('deal_review', pausingChild('deal_review'));
        engine.registerFlow('c_child', asChild(flow('c_child', [call('sub', 'deal_review'), end('ok')], [['start', 'sub'], ['sub', 'ok']])));
        engine.registerFlow('p_parent', parent('p_parent', 'c_child'));
        expect(isBound('p_parent'), 'the child calls the waiting flow on one branch').toBe(true);

        engine.registerFlow('c_child', asChild(concurrentCaller('c_child', 'deal_review')));
        expect(isBound('p_parent')).toBe(false);
        expect(stateOf(engine, 'p_parent')?.unboundCause).toBe('suspending_subflow_on_branch');

        engine.registerFlow('c_child', asChild(flow('c_child', [call('sub', 'deal_review'), end('ok')], [['start', 'sub'], ['sub', 'ok']])));
        expect(isBound('p_parent')).toBe(true);
    });

    it('a cycle of calls ends: two flows calling each other, neither holding the shape, arm', () => {
        const { engine, isBound } = rig();
        engine.registerFlow('c_child', relay('c_child', 'p_parent'));
        engine.registerFlow('p_parent', parent('p_parent', 'c_child'));
        expect(isBound('p_parent')).toBe(true);
    });

    it('CONTROL: a child with one `wait` (one pausing branch, nothing after it lost) arms the parent', () => {
        const { engine, isBound } = rig();
        engine.registerFlow('c_child', pausingChild('c_child'));
        engine.registerFlow('p_parent', parent('p_parent', 'c_child'));
        expect(isBound('p_parent')).toBe(true);
        expect(stateOf(engine, 'p_parent')?.unboundCause).toBeUndefined();
    });

    it('CONTROL: a child whose region body calls a suspending flow, the parent routing its failure through a `fault` edge, arms the parent (the region half stays one level deep)', () => {
        const { engine, isBound } = rig();
        engine.registerFlow('deal_review', pausingChild('deal_review'));
        const box: Node = {
            id: 'box', type: 'loop', label: 'Box',
            config: { collection: [1], iteratorVariable: 'item', body: { nodes: [call('inner', 'deal_review')], edges: [] } },
        };
        engine.registerFlow('c_child', flow('c_child', [box, end('ok')], [['start', 'box'], ['box', 'ok']], false));
        engine.registerFlow('p_parent', parent('p_parent', 'c_child', true));
        expect(isBound('p_parent')).toBe(true);
        expect(stateOf(engine, 'p_parent')?.unboundCause).toBeUndefined();
    });
});
