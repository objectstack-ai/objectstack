// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [ADR-0162 Execution item 8] A delegating step records the child runs it
// started (`childRunIds` on its step log entry): the one run of a `subflow`,
// on every exit, and for a `map` the item runs this execution of the step
// started. The approvals plugin follows the link to read every run of an
// approval's tree. A child that ends inside the call answers no `runId`, so
// the engine names the run it started for the context it was handed
// (`runStartedFor`).

import { describe, it, expect, vi } from 'vitest';
import { AutomationEngine } from './engine.js';
import { InMemoryFlowActivationStore } from './flow-activation-store.js';
import {
    registerSubflowNode,
    registerMapNode,
    registerWaitNode,
    registerLogicNodes,
} from './builtin/index.js';
import type { AutomationContext } from '@objectstack/spec/contracts';
import type { ExecutionStepLog } from '@objectstack/spec/automation';
import type { StepLogEntry } from './engine.js';
import { withLoaderSetFromPull } from './loader-set.test-support.js';

function createTestLogger(): any {
    const l: any = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
    l.child = () => l;
    return l;
}

function rig() {
    const engine = withLoaderSetFromPull(new AutomationEngine(createTestLogger()));
    engine.setFlowActivationStore(new InMemoryFlowActivationStore());
    const ctx = { logger: createTestLogger(), getService: () => undefined } as any;
    for (const register of [registerSubflowNode, registerMapNode, registerWaitNode, registerLogicNodes]) {
        (register as (e: AutomationEngine, c: unknown) => void)(engine, ctx);
    }
    return engine;
}

type Node = Record<string, unknown>;
const START: Node = { id: 'start', type: 'start', label: 'Start', config: {} };
const END: Node = { id: 'end', type: 'end', label: 'End' };
const NOOP: Node = { id: 'noop', type: 'assignment', label: 'Nothing', config: {} };
const WAIT: Node = { id: 'hold', type: 'wait', label: 'Hold', waitEventConfig: { eventType: 'timer', timerDuration: 'PT1H' } };
function chain(name: string, nodes: Node[]) {
    return {
        name, label: name, type: 'autolaunched',
        nodes: [START, ...nodes, END],
        edges: [START, ...nodes, END].slice(1).map((n, i, rest) => ({
            id: `e${i}`, source: (i === 0 ? START : rest[i - 1]).id as string, target: n.id as string,
        })),
    };
}
const sub = (flowName: string, id = 'call'): Node => ({ id, type: 'subflow', label: 'Call', config: { flowName } });
const map = (flowName: string, items: unknown[], id = 'each'): Node => ({ id, type: 'map', label: 'Each', config: { flowName, collection: items } });

// Type-level pin: the engine's exported step type declares the member the
// spec's step log declares, with the same type, so `getRun`'s answer is typed
// as the schema says. Compiled by the package's typecheck, invisible to vitest.
type Eq<A, B> = (<G>() => G extends A ? 1 : 2) extends <G>() => G extends B ? 1 : 2 ? true : false;
type Assert<T extends true> = T;
export type _ChildRunIdsInStep = Assert<
    Eq<Pick<StepLogEntry, 'childRunIds'>, Pick<ExecutionStepLog, 'childRunIds'>>
>;

const stepOf = async (engine: AutomationEngine, runId: string, nodeId: string) =>
    ((await engine.getRun(runId)) as any)?.steps?.filter((s: any) => s.nodeId === nodeId) ?? [];

describe('[ADR-0162 item 8] a delegating step records the child runs it started', () => {
    it('a subflow whose child completes inside the call: the step names the child run', async () => {
        const engine = rig();
        engine.registerFlow('child', chain('child', [NOOP]) as any);
        engine.registerFlow('parent', chain('parent', [sub('child')]) as any);
        const context = {} as AutomationContext;
        const out: any = await engine.execute('parent', context);
        expect(out.success).toBe(true);
        expect(out.runId, 'a completed run answers no runId').toBeUndefined();

        const parentRun = engine.runStartedFor(context)!;
        expect(parentRun).toBeTruthy();
        const [step] = await stepOf(engine, parentRun, 'call');
        expect(step.childRunIds).toHaveLength(1);
        const child: any = await engine.getRun(step.childRunIds[0]);
        expect(child?.flowName).toBe('child');
        expect(child?.status).toBe('completed');
        const [first] = await stepOf(engine, parentRun, 'start');
        expect(first.childRunIds, 'a step that started no run carries none').toBeUndefined();
    });

    it('a subflow whose child pauses: the parked step names the run its pause correlates with', async () => {
        const engine = rig();
        engine.registerFlow('child', chain('child', [WAIT]) as any);
        engine.registerFlow('parent', chain('parent', [sub('child')]) as any);
        const out: any = await engine.execute('parent', {} as AutomationContext);
        expect(out.status).toBe('paused');
        const [step] = await stepOf(engine, out.runId, 'call');
        const parked: any = await (engine as any).suspensionOf(out.runId);
        expect(parked.correlation).toBe(`subflow:${step.childRunIds[0]}`);
    });

    it('a map: the step names every item run it started, each a run of its own', async () => {
        const engine = rig();
        engine.registerFlow('item', chain('item', [NOOP]) as any);
        engine.registerFlow('batch', chain('batch', [map('item', [1, 2, 3])]) as any);
        const context = {} as AutomationContext;
        const out: any = await engine.execute('batch', context);
        expect(out.success).toBe(true);
        const steps = await stepOf(engine, engine.runStartedFor(context)!, 'each');
        const ids = steps.flatMap((s: any) => s.childRunIds ?? []);
        expect(ids).toHaveLength(3);
        expect(new Set(ids).size).toBe(3);
        for (const id of ids) expect(((await engine.getRun(id)) as any)?.flowName).toBe('item');
    });

    it('no run started: runStartedFor answers nothing for a flow that is not registered', async () => {
        const engine = rig();
        const context = {} as AutomationContext;
        const out: any = await engine.execute('missing', context);
        expect(out.success).toBe(false);
        expect(engine.runStartedFor(context)).toBeUndefined();
    });

    it('no run started: a child its start condition skips is named by no step and by runStartedFor', async () => {
        const engine = rig();
        const gated = chain('child', [NOOP]) as any;
        gated.nodes = gated.nodes.map((n: Node) => (n.type === 'start' ? { ...n, config: { condition: '1 == 2' } } : n));
        engine.registerFlow('child', gated);
        engine.registerFlow('parent', chain('parent', [sub('child')]) as any);

        const direct = {} as AutomationContext;
        const skipped: any = await engine.execute('child', direct);
        expect(skipped.output).toEqual({ skipped: true, reason: 'condition_not_met' });
        expect(engine.runStartedFor(direct), 'a skipped start leaves no history row, so it names no run').toBeUndefined();

        const context = {} as AutomationContext;
        const out: any = await engine.execute('parent', context);
        expect(out.success).toBe(true);
        const [step] = await stepOf(engine, engine.runStartedFor(context)!, 'call');
        expect(step.status).toBe('success');
        expect(step.childRunIds, 'the call started no run').toBeUndefined();
    });
});
