// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [ADR-0162 Execution item 8] A delegating step records the child runs it
// started (`childRunIds` on its step log entry): the one run of a `subflow`,
// on every exit, and for a `map` the item runs this execution of the step
// started, so a reader of one run's log can follow the link to every run of
// its tree. A child that ends inside the call answers no `runId`, so the
// engine names the run it started for the context it was handed
// (`runStartedFor`). A step names at most `MAX_STEP_CHILD_RUN_IDS` runs and
// says so where it started more (`childRunIdsTruncated`), and the history
// row sheds the links, marked, before it drops any step (seat ruling
// 7258590209).

import { describe, it, expect, vi } from 'vitest';
import { STARTED_BY_KEY } from '@objectstack/core';
import { AutomationEngine, MAX_STEP_CHILD_RUN_IDS } from './engine.js';
import { ObjectStoreSuspendedRunStore, type SuspendedRunStoreEngine } from './suspended-run-store.js';
import { InMemoryFlowActivationStore } from './flow-activation-store.js';
import {
    registerSubflowNode,
    registerMapNode,
    registerWaitNode,
    registerLogicNodes,
} from './builtin/index.js';
import type { AutomationContext } from '@objectstack/spec/contracts';
import type { ExecutionStepLog } from '@objectstack/spec/automation';
import type { RunRecord, StepLogEntry } from './engine.js';
import { withLoaderSetFromPull } from './loader-set.test-support.js';
import { assertEngineUpdateDispatch } from '@objectstack/metadata-core';
import { storesItemRows } from './item-records.testkit.js';

function createTestLogger(): any {
    const l: any = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
    l.child = () => l;
    return l;
}

function rig(store?: ConstructorParameters<typeof AutomationEngine>[1]) {
    const engine = withLoaderSetFromPull(new AutomationEngine(createTestLogger(), store));
    engine.setFlowActivationStore(new InMemoryFlowActivationStore());
    storesItemRows(engine);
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
    Eq<Pick<StepLogEntry, 'childRunIds' | 'childRunIdsTruncated'>, Pick<ExecutionStepLog, 'childRunIds' | 'childRunIdsTruncated'>>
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

/**
 * A stand-in for the `sys_automation_run` table, enough for
 * {@link ObjectStoreSuspendedRunStore}'s terminal write and read: rows keyed
 * by id, `where` by equality. No `delete`, so the write-time retention prune
 * is off and every row stays.
 */
function rowTable(): SuspendedRunStoreEngine & { rows: Map<string, any> } {
    const rows = new Map<string, any>();
    // Equality only: an operator or a combinator is refused, never read as a
    // field name.
    const matches = (row: any, where: Record<string, unknown> | undefined) =>
        !where || Object.entries(where).every(([k, v]) => {
            if (k.startsWith('$')) throw new Error(`rowTable: unsupported combinator ${k}`);
            if (v !== null && typeof v === 'object') throw new Error(`rowTable: unsupported operator on ${k}`);
            return row[k] === v;
        });
    return {
        rows,
        async find(_object, options) {
            const where = options?.where as Record<string, unknown> | undefined;
            if (where && Object.keys(where).length === 1 && typeof where.id === 'string') {
                const row = rows.get(where.id);
                return row ? [row] : [];
            }
            const out = [...rows.values()].filter((r) => matches(r, where));
            return typeof options?.limit === 'number' ? out.slice(0, options.limit) : out;
        },
        async insert(_object, data) {
            rows.set(String(data.id), { ...data });
            return data;
        },
        async update(_object, data, options) {
            // As strict as `ObjectQL.update`: the store updates its row by id.
            const dispatch = assertEngineUpdateDispatch(data, options);
            if (dispatch.kind !== 'by-id') throw new Error('rowTable: an update by id only');
            const id = String(dispatch.id);
            rows.set(id, { ...(rows.get(id) ?? { id }), ...data });
            return rows.get(id);
        },
    };
}

const flushWrites = () => new Promise<void>((r) => setTimeout(r, 20));
const runIdLike = (n: number) => `run_${String(n).padStart(8, '0')}-0000-4000-8000-000000000000`;

describe('[ADR-0162 item 8] the links a step carries are bounded (seat ruling 7258590209)', () => {
    it(`a map that starts more item runs than a step names: the first ${MAX_STEP_CHILD_RUN_IDS}, and the step says the list is cut`, async () => {
        const engine = rig();
        engine.registerFlow('item', chain('item', [NOOP]) as any);
        const items = Array.from({ length: MAX_STEP_CHILD_RUN_IDS + 5 }, (_, i) => ({ id: `rec_${i}` }));
        engine.registerFlow('batch', chain('batch', [{ ...map('item', items), config: { flowName: 'item', collection: items, itemObject: 'thing' } }]) as any);
        const context = { [STARTED_BY_KEY]: { kind: 'system' } } as AutomationContext;
        expect(((await engine.execute('batch', context)) as any).success).toBe(true);

        const [step] = await stepOf(engine, engine.runStartedFor(context)!, 'each');
        expect(step.childRunIds).toHaveLength(MAX_STEP_CHILD_RUN_IDS);
        expect(new Set(step.childRunIds).size).toBe(MAX_STEP_CHILD_RUN_IDS);
        expect(step.childRunIdsTruncated).toBe(true);
        // The first ones started, in order: the ids name the runs of the first
        // items, the first id the first item's run, the last the 200th's.
        const first: any = await engine.getRun(step.childRunIds[0]);
        const last: any = await engine.getRun(step.childRunIds[MAX_STEP_CHILD_RUN_IDS - 1]);
        expect(first?.flowName).toBe('item');
        expect(first?.trigger?.recordId).toBe('rec_0');
        expect(last?.trigger?.recordId).toBe(`rec_${MAX_STEP_CHILD_RUN_IDS - 1}`);
    });

    it(`a map of exactly ${MAX_STEP_CHILD_RUN_IDS} items names them all and is not marked`, async () => {
        const engine = rig();
        engine.registerFlow('item', chain('item', [NOOP]) as any);
        const items = Array.from({ length: MAX_STEP_CHILD_RUN_IDS }, (_, i) => i);
        engine.registerFlow('batch', chain('batch', [map('item', items)]) as any);
        const context = {} as AutomationContext;
        await engine.execute('batch', context);
        const [step] = await stepOf(engine, engine.runStartedFor(context)!, 'each');
        expect(step.childRunIds).toHaveLength(MAX_STEP_CHILD_RUN_IDS);
        expect(step.childRunIdsTruncated, 'a whole list carries no mark').toBeUndefined();
    });

    it('a map of 1,600 items, stored and read back after a restart: the history row keeps every step the run logged', async () => {
        // [M5 of review record 7258563513] 1,600 run ids named whole are more
        // than the row's 64 KB alone: halving the log from its head reached
        // the `map` step, the last one logged, and the row stored no step at
        // all. Bounded, the row keeps the three steps it kept before steps
        // named their child runs (an `end` node logs no step).
        const table = rowTable();
        const engine = rig(new ObjectStoreSuspendedRunStore(table, createTestLogger()));
        engine.registerFlow('item', chain('item', [NOOP]) as any);
        engine.registerFlow('batch', chain('batch', [{ ...NOOP, id: 'prepare' }, map('item', Array.from({ length: 1600 }, (_, i) => i))]) as any);
        const context = {} as AutomationContext;
        expect(((await engine.execute('batch', context)) as any).success).toBe(true);
        const runId = engine.runStartedFor(context)!;
        await flushWrites();

        const restarted = rig(new ObjectStoreSuspendedRunStore(table, createTestLogger()));
        const stored: any = await restarted.getRun(runId);
        expect(stored?.status).toBe('completed');
        expect(stored.steps.map((s: any) => s.nodeId)).toEqual(['start', 'prepare', 'each']);
        const each = stored.steps[2];
        expect(each.childRunIds).toHaveLength(MAX_STEP_CHILD_RUN_IDS);
        expect(each.childRunIdsTruncated).toBe(true);
        expect(table.rows.get(`run_${runId}`).steps_json.length).toBeLessThanOrEqual(64 * 1024);
    });
});

describe('[ADR-0162 item 8] the history row sheds the links before it drops a step (seat ruling 7258590209)', () => {
    const delegating = (n: number): StepLogEntry => ({
        nodeId: `each_${n}`, nodeType: 'map', status: 'success', startedAt: '2026-01-01T00:00:01.000Z',
        childRunIds: Array.from({ length: MAX_STEP_CHILD_RUN_IDS }, (_, i) => runIdLike(n * 1000 + i)),
        childRunIdsTruncated: true,
    });
    const plain = (nodeId: string): StepLogEntry => ({ nodeId, nodeType: 'assignment', status: 'success', startedAt: '2026-01-01T00:00:01.000Z' });
    const record = (steps: StepLogEntry[]): RunRecord => ({
        runId: 'r1', flowName: 'sweep', status: 'completed', startedAt: '2026-01-01T00:00:00.000Z', durationMs: 5, steps,
    });

    it('a log its links carry over the cap: every step is kept, each step that named child runs marked and without them', async () => {
        const table = rowTable();
        const store = new ObjectStoreSuspendedRunStore(table, createTestLogger());
        const steps = [plain('start'), ...Array.from({ length: 8 }, (_, n) => delegating(n)), plain('end')];
        expect(JSON.stringify(steps).length, 'the fixture is over the row cap with its links').toBeGreaterThan(64 * 1024);
        await store.recordTerminal(record(steps));

        const kept = (await store.loadTerminal('r1'))!.steps!;
        expect(kept.map((s) => s.nodeId), 'the steps a log without links keeps').toEqual(steps.map((s) => s.nodeId));
        for (const s of kept.slice(1, -1)) {
            expect(s.childRunIds).toBeUndefined();
            expect(s.childRunIdsTruncated).toBe(true);
        }
        expect(kept[0].childRunIdsTruncated, 'a step that named no child run is not marked').toBeUndefined();
        expect(kept[kept.length - 1]).toEqual(plain('end'));
    });

    it('a log under the cap keeps its links as they were', async () => {
        const table = rowTable();
        const store = new ObjectStoreSuspendedRunStore(table, createTestLogger());
        const steps = [plain('start'), delegating(0), plain('end')];
        await store.recordTerminal(record(steps));
        expect((await store.loadTerminal('r1'))!.steps).toEqual(steps);
    });

    const CAP = 64 * 1024;
    /** A step that named every child run it started: its list is whole, so it carries no mark. */
    const whole = (n: number): StepLogEntry => ({
        nodeId: `each_${n}`, nodeType: 'map', status: 'success', startedAt: '2026-01-01T00:00:01.000Z',
        childRunIds: Array.from({ length: MAX_STEP_CHILD_RUN_IDS }, (_, i) => runIdLike(n * 1000 + i)),
    });
    const padded = (nodeId: string, length: number): StepLogEntry => ({ ...plain(nodeId), warnings: ['x'.repeat(length)] });
    const withoutLinks = (steps: StepLogEntry[]) => steps.map(({ childRunIds: _links, ...rest }) => rest);

    it('a log still over the cap once its links are shed is halved: the newest steps are kept, each that named child runs marked', async () => {
        const table = rowTable();
        const store = new ObjectStoreSuspendedRunStore(table, createTestLogger());
        const steps = Array.from({ length: 16 }, (_, n) => [padded(`note_${n}`, 6 * 1024), delegating(n)]).flat();
        expect(JSON.stringify(withoutLinks(steps)).length, 'over the row cap without its links too').toBeGreaterThan(CAP);
        await store.recordTerminal(record(steps));

        const kept = (await store.loadTerminal('r1'))!.steps!;
        expect(table.rows.get('run_r1').steps_json.length).toBeLessThanOrEqual(CAP);
        expect(kept.length, 'steps were dropped').toBeLessThan(steps.length);
        expect(kept.map((s) => s.nodeId), 'the newest steps, in order').toEqual(steps.slice(steps.length - kept.length).map((s) => s.nodeId));
        const marked = kept.filter((s) => s.nodeType === 'map');
        expect(marked.length).toBeGreaterThan(0);
        for (const s of marked) {
            expect(s.childRunIds).toBeUndefined();
            expect(s.childRunIdsTruncated).toBe(true);
        }
        for (const s of kept.filter((k) => k.nodeType !== 'map')) expect(s.childRunIdsTruncated).toBeUndefined();
    });

    it('a log that fits the cap without its links by less than its marks cost is halved, where the same log that named no child run is kept whole', async () => {
        const MARK = ',"childRunIdsTruncated":true'.length;
        expect(MARK, 'what one mark costs').toBe(28);
        const build = (pad: number) => [padded('start', pad), ...Array.from({ length: 8 }, (_, n) => whole(n)), plain('end')];
        // Pad the log so that, without its links, it is 10 bytes under the cap: its 8 marks (224 bytes) put it over.
        const probe = JSON.stringify(withoutLinks(build(0))).length;
        const steps = build(CAP - 10 - probe);
        const bare = withoutLinks(steps);
        expect(JSON.stringify(bare).length).toBe(CAP - 10);
        expect(JSON.stringify(bare).length + 8 * MARK).toBeGreaterThan(CAP);

        const table = rowTable();
        const store = new ObjectStoreSuspendedRunStore(table, createTestLogger());
        await store.recordTerminal(record(steps));
        const kept = (await store.loadTerminal('r1'))!.steps!;
        expect(kept.length, 'halved: the marks did not fit').toBe(steps.length - Math.ceil(steps.length / 2));
        expect(kept.map((s) => s.nodeId)).toEqual(steps.slice(Math.ceil(steps.length / 2)).map((s) => s.nodeId));

        // The control: the same bytes from a log whose steps named no child run fit, and keep every step.
        const control = rowTable();
        const controlStore = new ObjectStoreSuspendedRunStore(control, createTestLogger());
        await controlStore.recordTerminal(record(bare));
        expect((await controlStore.loadTerminal('r1'))!.steps).toEqual(bare);
    });
});

describe('[#38905 item 2] the run a context started is one engine\'s own', () => {
    it('each context object names the run it started, on the engine that started it and on no other', async () => {
        const engineA = rig();
        const engineB = rig();
        engineA.registerFlow('child', chain('child', [NOOP]) as any);
        const first = {} as AutomationContext;
        const second = {} as AutomationContext;
        await engineA.execute('child', first);
        await engineA.execute('child', second);

        const runOfFirst = engineA.runStartedFor(first);
        const runOfSecond = engineA.runStartedFor(second);
        expect(runOfFirst).toBeTruthy();
        expect(runOfSecond).toBeTruthy();
        expect(runOfFirst).not.toBe(runOfSecond);
        expect(((await engineA.getRun(runOfFirst!)) as any)?.flowName).toBe('child');
        expect(engineB.runStartedFor(first), 'engine B started no run for this context').toBeUndefined();

        // The same context handed to a second call names the later run.
        await engineA.execute('child', first);
        expect(engineA.runStartedFor(first)).toBeTruthy();
        expect(engineA.runStartedFor(first)).not.toBe(runOfFirst);
    });
});
