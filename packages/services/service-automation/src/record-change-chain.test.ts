// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The bound on record-change chains (`./record-change-chain.ts`): a run that a
 * record-change trigger starts, inside a write another such run made, is the
 * next link of that run's chain, and a link past the limit is refused.
 *
 * The harness stands in for the data engine: `write(object, id)` fires every
 * flow armed on `object`, as the record-change trigger does for a real write.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { RECORD_CHANGE_CHAIN_WINDOW_MS } from '@objectstack/core';
import { defineActionDescriptor } from '@objectstack/spec/automation';
import type { AutomationContext, AutomationResult } from '@objectstack/spec/contracts';
import { AutomationEngine } from './engine.js';
import { InMemorySuspendedRunStore } from './suspended-run-store.js';
import { withScheduledWorkOn } from './deployment-switch.test-support.js';
import type { SuspendedRunStore } from './engine-resume.js';
import {
    DEFAULT_MAX_RECORD_CHANGE_CHAIN_DEPTH,
    RECORD_CHANGE_CHAIN_CONTEXT_KEY,
} from './record-change-chain.js';

type Armed = { flowName: string; object?: string; refuseWrite?: () => string | undefined; fire: (ctx: AutomationContext) => Promise<unknown> };

/** Stops a harness whose bound does not hold, so a red run ends. */
const RUNAWAY = 60;

function harness(options?: { limit?: number; store?: SuspendedRunStore }) {
    const errors: Array<{ message: string; meta: unknown }> = [];
    const logger = {
        debug() {}, info() {}, warn() {},
        error(message: string, _err?: unknown, meta?: unknown) { errors.push({ message, meta }); },
    } as never;
    const engine = new AutomationEngine(logger, options?.store, { maxRecordChangeChainDepth: options?.limit });
    const armed: Armed[] = [];
    engine.registerTrigger({
        type: 'record_change',
        start(binding, callback) {
            armed.push({ flowName: binding.flowName, object: binding.object, refuseWrite: binding.refuseWrite, fire: callback as Armed['fire'] });
        },
        stop(flowName) {
            const at = armed.findIndex((a) => a.flowName === flowName);
            if (at >= 0) armed.splice(at, 1);
        },
    });

    const ran: string[] = [];
    let writes = 0;
    const write = async (object: string, extra?: Record<string, unknown>) => {
        writes += 1;
        if (writes > RUNAWAY) return;
        const record = { id: `${object}-${writes}` };
        for (const a of armed.filter((x) => x.object === object)) {
            await a.fire({ record, object, event: 'record-after-insert', params: record, ...extra } as AutomationContext);
        }
    };
    engine.registerNodeExecutor({
        type: 'write_to',
        async execute(node, variables) {
            ran.push(String(variables.get('$flowName')));
            for (const object of (node.config as { objects: string[] }).objects) await write(object);
            return { success: true };
        },
    });
    engine.registerNodeExecutor({
        type: 'park',
        descriptor: defineActionDescriptor({ type: 'park', version: '1.0.0', name: 'Park', supportsPause: true, resumeAuthority: 'any' }),
        async execute() { return { success: true, suspend: true, correlation: 'park' }; },
    });

    const flow = (name: string, object: string, middle: Array<{ type: string; config?: unknown }>) => {
        const nodes = [
            { id: 'start', type: 'start', label: 'Start', config: { objectName: object, triggerType: 'record-after-insert' } },
            ...middle.map((m, i) => ({ id: `n${i}`, label: `n${i}`, ...m })),
            { id: 'end', type: 'end', label: 'End' },
        ];
        engine.registerFlow(name, {
            name, label: name, type: 'record_change', status: 'active', nodes,
            edges: nodes.slice(1).map((n, i) => ({ id: `e${i}`, source: nodes[i]!.id, target: n.id })),
        } as never);
    };
    const asks = (flowName: string) => armed.find((a) => a.flowName === flowName)!.refuseWrite;
    const refusals = () => errors.filter((e) => JSON.stringify(e.meta).includes('Record-change chain limit reached'));
    return { engine, flow, write, ran, errors, asks, refusals, writes: () => writes };
}

const writeTo = (...objects: string[]) => ({ type: 'write_to', config: { objects } });

/** A store that writes a record on `object` for each terminal row. */
function recordedRunsWrite(object: string, h: () => { write(object: string): Promise<void> }) {
    const store = new InMemorySuspendedRunStore();
    const record = store.recordTerminal.bind(store);
    store.recordTerminal = async (row) => { await record(row); await h().write(object); };
    return store;
}

describe('record-change chain limit', () => {
    afterEach(() => { vi.useRealTimers(); });

    it('refuses the link past the default limit, and names the chain', async () => {
        const h = harness();
        h.flow('on_a', 'a', [writeTo('b')]);
        h.flow('on_b', 'b', [writeTo('a')]);

        await h.write('a');

        expect(DEFAULT_MAX_RECORD_CHANGE_CHAIN_DEPTH).toBe(16);
        expect(h.ran).toHaveLength(16);
        expect(h.refusals()).toHaveLength(1);
        const said = JSON.stringify(h.refusals()[0]!.meta);
        expect(said).toContain('… → on_a → on_b → on_a → on_b → on_a');
        expect(said).toContain('the limit is 16');
    });

    it('counts to the limit the host configured', async () => {
        const h = harness({ limit: 3 });
        h.flow('again', 'a', [writeTo('a')]);

        await h.write('a');

        expect(h.ran).toHaveLength(3);
        expect(JSON.stringify(h.refusals()[0]!.meta)).toContain('are again → again → again → again.');
    });

    it('records the refused run in the flow\'s history, with the reason', async () => {
        const h = harness({ limit: 2 });
        h.flow('again', 'a', [writeTo('a')]);

        await h.write('a');

        const runs = await h.engine.listRuns('again');
        expect(runs.map((r) => r.status).sort()).toEqual(['completed', 'completed', 'failed']);
        const refused = runs.find((r) => r.status === 'failed')!;
        expect(refused.error).toContain('chain are again → again → again.');
        expect(refused.steps).toEqual([]);
        expect(refused.trigger?.object).toBe('a');
    });

    it('does not let the refusal\'s own history row start another run', async () => {
        const h: ReturnType<typeof harness> = harness({ limit: 2, store: recordedRunsWrite('run', () => h) });
        h.flow('on_run', 'run', [{ type: 'write_to', config: { objects: [] } }]);

        await h.write('run');
        await vi.waitFor(() => expect(h.refusals()).toHaveLength(2));

        expect(h.ran).toHaveLength(2);
        const runs = await h.engine.listRuns('on_run');
        expect(runs.filter((r) => r.status === 'failed')).toHaveLength(1);
        expect(h.writes()).toBe(4);
    });

    it('refuses a link whose start condition cannot be evaluated', async () => {
        const h: ReturnType<typeof harness> = harness({ limit: 2, store: recordedRunsWrite('run', () => h) });
        h.engine.registerFlow('on_run', {
            name: 'on_run', label: 'on_run', type: 'record_change', status: 'active',
            nodes: [
                { id: 'start', type: 'start', label: 'Start', config: { objectName: 'run', triggerType: 'record-after-insert', condition: 'missing.field == 1' } },
                { id: 'end', type: 'end', label: 'End' },
            ],
            edges: [{ id: 'e', source: 'start', target: 'end' }],
        } as never);

        await h.write('run');
        await vi.waitFor(() => expect(h.refusals()).toHaveLength(2));

        expect(h.writes()).toBe(4);
    });

    it('starts a new chain for each write made outside a run', async () => {
        const h = harness({ limit: 2 });
        h.flow('on_a', 'a', [writeTo('b')]);
        h.flow('on_b', 'b', [writeTo('c')]);

        for (let i = 0; i < 5; i++) await h.write('a');

        expect(h.ran).toHaveLength(10);
        expect(h.refusals()).toHaveLength(0);
    });

    it('counts depth, not siblings: one run may write many records', async () => {
        const h = harness({ limit: 2 });
        h.flow('on_a', 'a', [writeTo(...Array.from({ length: 20 }, () => 'b'))]);
        h.flow('on_b', 'b', [writeTo('c')]);

        await h.write('a');

        expect(h.ran.filter((f) => f === 'on_b')).toHaveLength(20);
        expect(h.refusals()).toHaveLength(0);
    });

    it('keeps the chain through a pause, in an engine that did not start the run', async () => {
        const store = new InMemorySuspendedRunStore();
        const build = () => {
            const h = harness({ limit: 3, store });
            h.flow('waits', 'a', [{ type: 'park' }, writeTo('a')]);
            return h;
        };
        await build().write('a');

        // Each hop resumes in a fresh engine over the same store.
        const resumed: Array<ReturnType<typeof harness>> = [];
        for (let hop = 0; hop < 6; hop++) {
            const paused = await store.list();
            if (paused.length === 0) break;
            const h = build();
            resumed.push(h);
            const answer: AutomationResult = await h.engine.resume(paused[0]!.runId);
            expect(answer.success).toBe(true);
        }

        expect(resumed).toHaveLength(3);
        expect(resumed.flatMap((h) => h.refusals())).toHaveLength(1);
    });

    /** Run `flow` paused hop by hop, each resumed `gap` ms after the hop before it. */
    const hopsApart = async (gap: number) => {
        vi.useFakeTimers({ toFake: ['Date'] });
        const store = new InMemorySuspendedRunStore();
        const h = harness({ limit: 2, store });
        h.flow('waits', 'a', [{ type: 'park' }, writeTo('a')]);
        await h.write('a');
        for (let hop = 0; hop < 6; hop++) {
            const [paused] = await store.list();
            if (!paused) break;
            vi.setSystemTime(Date.now() + gap);
            await h.engine.resume(paused.runId);
        }
        return h;
    };

    it('does not count a link that started an hour ago: a flow that waits between writes is a schedule', async () => {
        const h = await hopsApart(RECORD_CHANGE_CHAIN_WINDOW_MS);

        expect(RECORD_CHANGE_CHAIN_WINDOW_MS).toBe(3_600_000);
        expect(h.ran).toHaveLength(6);
        expect(h.refusals()).toHaveLength(0);
    });

    it('counts a link that started just under an hour ago, however old the chain is', async () => {
        const h = await hopsApart(RECORD_CHANGE_CHAIN_WINDOW_MS - 1);

        expect(h.ran).toHaveLength(2);
        expect(h.refusals()).toHaveLength(1);
    });

    it('limits the chain that follows a restart of the count to 16 runs again', async () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        const store = new InMemorySuspendedRunStore();
        const h = harness({ store });
        h.flow('waits', 'a', [{ type: 'park' }, writeTo('b')]);
        h.flow('fast', 'b', [writeTo('b')]);
        await h.write('a');

        const [paused] = await store.list();
        vi.setSystemTime(Date.now() + RECORD_CHANGE_CHAIN_WINDOW_MS);
        await h.engine.resume(paused!.runId);

        expect(h.ran.filter((f) => f === 'fast')).toHaveLength(16);
        expect(h.refusals()).toHaveLength(1);
    });

    it('ignores a chain the caller put on the context', async () => {
        const h = harness({ limit: 2 });
        h.flow('on_a', 'a', [writeTo('b')]);
        const claimed = { depth: 99, flows: ['x'], at: Date.now() };

        await h.write('a', { [RECORD_CHANGE_CHAIN_CONTEXT_KEY]: claimed });

        expect(h.ran).toEqual(['on_a']);
        expect(h.refusals()).toHaveLength(0);
    });

    it('tells a trigger that asks ahead of a write whether the run it starts is past the limit', async () => {
        const h = harness({ limit: 2 });
        const answers: Array<string | undefined> = [];
        h.engine.registerNodeExecutor({
            type: 'ask',
            async execute() { answers.push(h.asks('on_c')!()); return { success: true }; },
        });
        h.flow('on_a', 'a', [{ type: 'ask' }, writeTo('b')]);
        h.flow('on_b', 'b', [{ type: 'ask' }]);
        h.flow('on_c', 'c', []);

        expect(h.asks('on_c')!()).toBeUndefined();
        await h.write('a');

        expect(answers).toEqual([undefined, expect.any(String)]);
        expect(answers[1]).toContain("the run of flow 'on_c' on object 'c' that this write starts would be number 3");
        expect(answers[1]).toContain('chain are on_a → on_b → on_c. The write was refused before anything was stored.');
    });

    it('refuses a limit that is not a whole number of at least 1', () => {
        for (const limit of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
            expect(() => harness({ limit })).toThrow(/maxRecordChangeChainDepth must be a whole number/);
        }
    });
});

describe('a trigger that starts no record-change run', () => {
    withScheduledWorkOn();

    it('is given nothing to ask ahead of a write', () => {
        const h = harness();
        const bindings: Array<{ refuseWrite?: unknown }> = [];
        h.engine.registerTrigger({ type: 'time_relative', start(binding) { bindings.push(binding); }, stop() {} });
        h.engine.registerFlow('nightly', {
            name: 'nightly', label: 'nightly', type: 'schedule', status: 'active',
            nodes: [
                { id: 'start', type: 'start', label: 'Start', config: { timeRelative: { object: 'a', dateField: 'due', offsetDays: [1] } } },
                { id: 'end', type: 'end', label: 'End' },
            ],
            edges: [{ id: 'e', source: 'start', target: 'end' }],
        } as never);

        expect(bindings).toHaveLength(1);
        expect(bindings[0]!.refuseWrite).toBeUndefined();
    });
});
