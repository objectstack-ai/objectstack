// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A called flow, or a batch item, that waits for an answer and fails after it:
 * the step that waits for it fails in the run above, which then follows the
 * step's `fault` edge or goes on (`continue_on_error`), as it does when the
 * failure comes inside the call. Where neither holds, the run above fails.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { defineActionDescriptor } from '@objectstack/spec/automation';
import { RESUME_AUTHORITY_SERVICE } from '@objectstack/spec/contracts';
import { AutomationEngine } from './engine.js';
import { InMemorySuspendedRunStore } from './suspended-run-store.js';
import { registerMapNode } from './builtin/map-node.js';
import { registerSubflowNode } from './builtin/subflow-node.js';
import { runOnBehalfOf } from './runtime-identity.js';

type Edge = { source: string; target: string; type?: string };
const node = (id: string, type: string, config: Record<string, unknown> = {}) => ({ id, type, label: id, config });
/** A flow of `nodes` in a row, with `extra` nodes and edges beside the row. */
const flow = (
    name: string,
    nodes: Array<{ id: string }>,
    strategy?: string,
    extra: { nodes?: Array<{ id: string }>; edges?: Edge[] } = {},
) => {
    const row = [node('start', 'start'), ...nodes, node('end', 'end')];
    const edges: Edge[] = [...row.slice(1).map((n, i) => ({ source: row[i]!.id, target: n.id })), ...(extra.edges ?? [])];
    return {
        name, label: name, type: 'autolaunched',
        variables: [{ name: 'answer', type: 'text', isInput: false, isOutput: true }],
        ...(strategy ? { errorHandling: { strategy, ...(strategy === 'retry' ? { maxRetries: 1 } : {}) } } : {}),
        nodes: [...row, ...(extra.nodes ?? [])],
        edges: edges.map((e, i) => ({ id: `e${i}`, ...e })),
    };
};
const call = (flowName: string) => node('call', 'subflow', { flowName, outputVariable: 'result' });
const each = (flowName: string) => node('each', 'map', { collection: { dialect: 'cel', source: '[1, 2, 3]' }, flowName, outputVariable: 'results' });
/** `definition` with a label on the way out of `from`. */
const labelled = (definition: ReturnType<typeof flow>, from: string) => ({
    ...definition, edges: definition.edges.map((e) => (e.source === from ? { ...e, label: 'done' } : e)),
});
const mark = (id: string) => node(id, 'mark');
const onFault = (from: string) => ({ nodes: [mark('handler')], edges: [{ source: from, target: 'handler', type: 'fault' }] });

/** What ran, with what it read. */
let ran: Array<{ at: string; result?: unknown; results?: unknown; error?: unknown; onBehalfOf?: string; permissions?: unknown }>;
/** The answers a step after the pause fails on. */
let bad: Set<string>;
/** Ids of `mark` steps that fail. */
let failing: Set<string>;
let said: Array<{ level: string; message: string }>;
const logger = {
    info() {}, debug() {},
    warn(message: string) { said.push({ level: 'warn', message }); },
    error(message: string) { said.push({ level: 'error', message }); },
    child() { return logger; },
} as never;

function engineOver(store: InMemorySuspendedRunStore): AutomationEngine {
    const engine = new AutomationEngine(logger, store);
    engine.registerNodeExecutor({
        type: 'ask',
        descriptor: defineActionDescriptor({ type: 'ask', version: '1.0.0', name: 'Ask', supportsPause: true, resumeAuthority: 'any' }),
        async execute(n) {
            return { success: true, suspend: true, screen: { nodeId: n.id, title: 'Ask', fields: [{ name: 'answer', label: 'Answer', type: 'text' }] } };
        },
    });
    engine.registerNodeExecutor({
        type: 'check',
        async execute(_n, variables) {
            return bad.has(String(variables.get('answer')))
                ? { success: false, error: 'boom', metrics: { selected: 0, acted: 1 } }
                : { success: true, metrics: { selected: 0, acted: 1 } };
        },
    });
    engine.registerNodeExecutor({
        type: 'mark',
        async execute(n, variables, context) {
            ran.push({
                at: n.id, result: variables.get('result'), results: variables.get('results'),
                error: (variables.get('$error') as { message?: string } | undefined)?.message,
                onBehalfOf: runOnBehalfOf(context)?.userId,
                permissions: (context as { permissions?: unknown } | undefined)?.permissions,
            });
            return failing.has(n.id) ? { success: false, error: `${n.id} broke` } : { success: true };
        },
    });
    const ctx = { logger, getService() { throw new Error('none'); } } as never;
    registerMapNode(engine, ctx);
    registerSubflowNode(engine, ctx);
    const go = 'continue_on_error';
    for (const definition of [
        flow('item', [node('ask', 'ask'), node('check', 'check')]),
        flow('caller', [call('item'), mark('after')], go),
        flow('stops', [call('item'), mark('after')]),
        flow('retries', [call('item'), mark('after')], 'retry'),
        flow('routes', [call('item'), mark('after')], undefined, onFault('call')),
        flow('both', [call('item'), mark('after')], go, onFault('call')),
        flow('top', [call('stops'), mark('top_after')], go),
        flow('works', [node('first', 'check'), call('item'), mark('after')]),
        flow('top_works', [call('works'), mark('top_after')], go),
        flow('stops_too', [call('works'), mark('after')]),
        flow('far_above_works', [call('stops_too'), mark('top_after')], go),
        flow('top_stops', [call('caller'), mark('top_after')]),
        flow('batch', [each('item'), mark('after')], go),
        flow('batch_stops', [each('item'), mark('after')]),
        flow('batch_routes', [each('item'), mark('after')], undefined, onFault('each')),
        labelled(flow('picks', [call('item'), mark('after')], go), 'call'),
        labelled(flow('batch_picks', [each('item'), mark('after')], go), 'each'),
        flow('then_asks', [call('item'), node('later', 'ask'), mark('after')], go),
    ]) engine.registerFlow(definition.name, definition as never);
    engine.sealNodeTypeVocabulary();
    return engine;
}

let store: InMemorySuspendedRunStore;
let engine: AutomationEngine;
beforeEach(() => {
    ran = []; said = []; bad = new Set(['bad']); failing = new Set();
    store = new InMemorySuspendedRunStore();
    engine = engineOver(store);
});

const at = () => ran.map((r) => r.at);
const parked = (flowName: string) => {
    const found = engine.listSuspendedRuns().filter((r) => r.flowName === flowName);
    expect(found).toHaveLength(1);
    return found[0]!.runId;
};
const answer = (runId: string, value: string) => engine.resume(runId, { variables: { answer: value } });
const statusOf = async (runId: string) => (await engine.getRun(runId))?.status;

/** The two ids a person can answer by: the waiting run's own, and the run they started. */
describe.each(['its own id', 'the id of the run that called it'])('a called flow that fails after its pause, answered by %s', (by) => {
    const own = by === 'its own id';
    /** Start `flowName`, and answer its item; what the caller was told, and the started run's id. */
    const run = async (flowName: string, value = 'bad') => {
        const { runId } = await engine.execute(flowName, {} as never);
        const told = await answer(own ? parked('item') : runId!, value);
        return { runId: runId!, told };
    };

    it('the calling flow goes on, without the result, and its history counts the failed step', async () => {
        const { runId, told } = await run('caller');
        expect(at()).toEqual(['after']);
        expect(ran[0]!.result).toBeUndefined();
        expect(ran[0]!.error).toBe("subflow 'item' failed: Node 'check' failed: boom");
        expect(await statusOf(runId)).toBe('completed');
        expect((await engine.getRun(runId))!.summary).toMatchObject({ failed: 1, acted: 1 });
        // The answer is that of the run it was sent to.
        expect(told.success).toBe(!own);
        expect(engine.listSuspendedRuns()).toEqual([]);
        expect(said).toEqual([]);
    });

    it.each(['routes', 'both'])('the `fault` edge of the step is followed, and wins (%s)', async (flowName) => {
        const { runId } = await run(flowName);
        expect(at()).toEqual(['handler']);
        expect(ran[0]!.error).toBe("subflow 'item' failed: Node 'check' failed: boom");
        expect(await statusOf(runId)).toBe('completed');
    });

    it.each(['stops', 'retries'])('CONTROL: a flow that does neither fails where it waited (%s)', async (flowName) => {
        const { runId } = await run(flowName);
        expect(ran).toEqual([]);
        expect(await statusOf(runId)).toBe('failed');
        expect(engine.listSuspendedRuns()).toEqual([]);
    });

    it('a step with a label on its way out picks the way, so the calling flow stops', async () => {
        const { runId } = await run('picks');
        expect(at()).toEqual([]);
        expect(await statusOf(runId)).toBe('failed');
    });

    it('CONTROL: an answer that does not fail gives the result', async () => {
        const { runId } = await run('caller', 'fine');
        expect(ran).toMatchObject([{ at: 'after', result: { answer: 'fine' } }]);
        expect((await engine.getRun(runId))!.summary).toMatchObject({ failed: 0 });
    });

    it('a run in between that does not take it fails, and the first one above that does goes on', async () => {
        const { runId } = await run('top');
        expect(at()).toEqual(['top_after']);
        expect(ran[0]!.error).toContain('boom');
        expect(await statusOf(runId)).toBe('completed');
    });

    it.each(['top_works', 'far_above_works'])('what the runs below it wrote counts for the run that goes on, however far below (%s)', async (flowName) => {
        const { runId } = await run(flowName);
        expect(at()).toEqual(['top_after']);
        // One write of `works` before its pause, one of `item` after it.
        expect((await engine.getRun(runId))!.summary).toMatchObject({ failed: 1, acted: 2 });
    });

    it('a run that went on hands its own result up as any other', async () => {
        const { runId } = await run('top_stops');
        expect(at()).toEqual(['after', 'top_after']);
        expect(await statusOf(runId)).toBe('completed');
        expect((await engine.getRun(runId))!.summary).toMatchObject({ failed: 1 });
    });

    it('a run that goes on and pauses again waits there, and takes its answer', async () => {
        const { runId } = await run('then_asks');
        expect(parked('then_asks')).toBe(runId);
        expect((await answer(runId, 'fine')).success).toBe(true);
        expect(at()).toEqual(['after']);
        expect(ran[0]!.result).toBeUndefined();
    });
});

describe('a batch whose item fails after its pause', () => {
    it('goes on with the next item, and the failed one keeps its slot', async () => {
        const { runId } = await engine.execute('batch', {} as never);
        const failed = parked('item');
        await answer(failed, 'bad');
        await answer(parked('item'), 'fine');
        await answer(parked('item'), 'fine');
        expect(ran).toHaveLength(1);
        expect(ran[0]!.results).toEqual([{ $status: 'failed', $itemRunId: failed }, { answer: 'fine' }, { answer: 'fine' }]);
        expect(await statusOf(runId!)).toBe('completed');
        expect((await engine.getRun(runId!))!.summary).toMatchObject({ failed: 1, acted: 3 });
    });

    it('goes on with a label on its way out: a failed item is no failure of the batch', async () => {
        await engine.execute('batch_picks', {} as never);
        for (const value of ['1', 'bad', '3']) await answer(parked('item'), value);
        expect(at()).toEqual(['after']);
    });

    it('goes on past its last item too', async () => {
        const { runId } = await engine.execute('batch', {} as never);
        for (const value of ['fine', 'bad', 'bad']) await answer(parked('item'), value);
        expect((ran[0]!.results as Array<{ $status?: string }>).map((r) => r.$status)).toEqual([undefined, 'failed', 'failed']);
        expect((await engine.getRun(runId!))!.summary).toMatchObject({ failed: 2 });
    });

    it('follows its `fault` edge at the first failed item, which ends the batch', async () => {
        const { runId } = await engine.execute('batch_routes', {} as never);
        await answer(parked('item'), 'fine');
        await answer(parked('item'), 'bad');
        expect(at()).toEqual(['handler']);
        expect(ran[0]!.error).toBe("map 'each': item 1 (subflow 'item') failed: Node 'check' failed: boom");
        expect(await statusOf(runId!)).toBe('completed');
        expect(engine.listSuspendedRuns()).toEqual([]);
    });

    it('starts afresh when its `fault` path leads back to it', async () => {
        engine.registerFlow('batch_again', flow('batch_again', [each('item'), mark('after')], undefined, {
            nodes: [mark('handler')],
            edges: [{ source: 'each', target: 'handler', type: 'fault' }, { source: 'handler', target: 'each', type: 'back' }],
        }) as never);
        await engine.execute('batch_again', {} as never);
        for (const value of ['fine', 'bad', 'fine', 'fine', 'fine']) await answer(parked('item'), value);
        expect(at()).toEqual(['handler', 'after']);
        expect(ran[1]!.results).toEqual([{ answer: 'fine' }, { answer: 'fine' }, { answer: 'fine' }]);
    });

    it('CONTROL: fails under the default', async () => {
        const { runId } = await engine.execute('batch_stops', {} as never);
        await answer(parked('item'), 'bad');
        expect(ran).toEqual([]);
        expect(await statusOf(runId!)).toBe('failed');
    });
});

describe('what the run that goes on is and can be repaired to', () => {
    it.each(['its own id', "its caller's id"])('is bounded as the delegation that ended the item was, resumed by %s', async (by) => {
        const throughAgent = {
            [RESUME_AUTHORITY_SERVICE]: true, resumedBy: 'ann', onBehalfOf: { userId: 'ann' }, performedBy: { clientId: 'agent' }, permissions: ['a'],
        };
        const decide = async (who: object) => {
            ran = [];
            const { runId } = await engine.execute('caller', { userId: 'ann', permissions: ['a', 'b'] } as never);
            const signal = { variables: { answer: 'bad' }, ...who };
            await engine.resume(by === 'its own id' ? parked('item') : runId!, signal as never);
            return ran.map(({ at, onBehalfOf, permissions }) => ({ at, onBehalfOf, permissions }));
        };
        expect(await decide(throughAgent)).toEqual([{ at: 'after', onBehalfOf: 'ann', permissions: ['a'] }]);
        expect(await decide({})).toEqual([{ at: 'after', onBehalfOf: undefined, permissions: ['a', 'b'] }]);
    });

    it('goes on too when a branch beside the pause of the called run is what fails it', async () => {
        let open!: () => void;
        const opened = new Promise<void>((resolve) => { open = resolve; });
        engine.registerNodeExecutor({ type: 'late', async execute() { await opened; return { success: true }; } });
        engine.registerFlow('fan', {
            ...flow('fan', [node('ask', 'ask')], undefined, {
                nodes: [node('late', 'late'), node('ask_too', 'ask')],
                edges: [{ source: 'start', target: 'late' }, { source: 'late', target: 'ask_too' }, { source: 'ask_too', target: 'end' }],
            }),
        } as never);
        engine.registerFlow('calls_fan', flow('calls_fan', [call('fan'), mark('after')], 'continue_on_error') as never);
        const { runId } = await engine.execute('calls_fan', {} as never);
        open();
        await vi.waitFor(async () => expect(await statusOf(runId!)).toBe('completed'));
        expect(at()).toEqual(['after']);
        expect(ran[0]!.error).toContain("subflow 'fan' failed");
        expect(engine.listSuspendedRuns()).toEqual([]);
    });

    it('is left alone when the failed item is restored and answered again', async () => {
        const { runId } = await engine.execute('then_asks', {} as never);
        const item = parked('item');
        await answer(item, 'bad');
        for (const value of ['bad', 'fine']) {
            const restored = await engine.restoreConsumedSuspension(item);
            expect(restored.restored).toBe(true);
            await answer(item, value);
            // Still at its own later question.
            expect(parked('then_asks')).toBe(runId);
            expect(await statusOf(runId!)).toBe('paused');
        }
    });

    it('failing at a later pause, is not restored with the item it went on past', async () => {
        engine.registerFlow('later_breaks', flow('later_breaks', [call('item'), node('later', 'ask'), node('check', 'check')], undefined, {
            nodes: [], edges: [{ source: 'call', target: 'later', type: 'fault' }],
        }) as never);
        const broke = (await engine.execute('later_breaks', {} as never)).runId!;
        const other = parked('item');
        await answer(other, 'bad');
        await answer(broke, 'bad');
        await vi.waitFor(async () => expect(await statusOf(broke)).toBe('failed'));
        const restored = await engine.restoreConsumedSuspension(other);
        expect(restored.restored).toBe(true);
        expect(restored.chain).toBeUndefined();
        expect(engine.listSuspendedRuns().map((r) => r.runId)).toEqual([other]);
    });

    it('failing further on, is restored with the item it waited for', async () => {
        engine.registerFlow('breaks', flow('breaks', [call('item'), mark('after')], undefined, onFault('call')) as never);
        failing.add('handler');
        const { runId } = await engine.execute('breaks', {} as never);
        const item = parked('item');
        await answer(item, 'bad');
        await vi.waitFor(async () => expect(await statusOf(runId!)).toBe('failed'));
        expect(said.filter((s) => s.level === 'error').map((s) => s.message).join()).toContain(`its parent run '${runId}' went on past that and is now STRANDED`);

        failing.clear(); ran = [];
        const restored = await engine.restoreConsumedSuspension(runId!);
        expect(restored.chain?.map((c) => c.runId)).toEqual([item, runId]);
        await answer(item, 'fine');
        expect(ran).toMatchObject([{ at: 'after', result: { answer: 'fine' } }]);
    });

    it('takes the failure kept with its pause when the item cannot be restored', async () => {
        engine.registerFlow('gone', flow('gone', [node('ask', 'ask'), node('check', 'check')]) as never);
        engine.registerFlow('breaks', flow('breaks', [call('gone')], undefined, onFault('call')) as never);
        failing.add('handler');
        const { runId } = await engine.execute('breaks', {} as never);
        const item = parked('gone');
        engine.unregisterFlow('gone');
        // The item's flow is gone, so it is failed without a step of it running.
        expect((await answer(item, 'fine')).code).toBe('RUN_NOT_FOUND');
        expect(at()).toEqual(['handler']);
        failing.clear(); ran = [];
        const restored = await engine.restoreConsumedSuspension(runId!);
        expect(restored).toMatchObject({ restored: true });
        // It asks nothing more: the next resume gives it the failure, and tells what it did not use.
        expect(await engine.isSuspendedRunReadyToContinue(runId!)).toBe(true);
        expect(await answer(runId!, 'fine')).toMatchObject({ success: true, unusedAnswer: { variables: ['answer'] } });
        expect(ran).toMatchObject([{ at: 'handler' }]);
        expect(ran[0]!.error).toContain("subflow 'gone' failed: Flow 'gone' not found");
    });

    it.each(['the called run', 'the calling run'])('counts what the called run wrote before its flow was gone (answered at %s)', async (by) => {
        engine.registerFlow('gone', flow('gone', [node('first', 'check'), node('ask', 'ask')]) as never);
        engine.registerFlow('goes_past', flow('goes_past', [call('gone'), mark('after')], 'continue_on_error') as never);
        const { runId } = await engine.execute('goes_past', {} as never);
        const item = parked('gone');
        engine.unregisterFlow('gone');
        await answer(by === 'the called run' ? item : runId!, 'fine');
        expect(at()).toEqual(['after']);
        expect((await engine.getRun(runId!))!.summary).toMatchObject({ failed: 1, acted: 1 });
    });

    it('answered at the run in between, that run fails and the one above it counts the writes too', async () => {
        const { runId } = await engine.execute('top_works', {} as never);
        const told = await answer(parked('works'), 'bad');
        expect(told).toMatchObject({ success: false, summary: { acted: 2 } });
        expect(at()).toEqual(['top_after']);
        expect((await engine.getRun(runId!))!.summary).toMatchObject({ failed: 1, acted: 2 });
    });

    it('tells an answer that no step read, when the called run could no longer go on', async () => {
        engine.registerFlow('gone', flow('gone', [node('ask', 'ask')]) as never);
        engine.registerFlow('goes_past', flow('goes_past', [call('gone'), mark('after')], 'continue_on_error') as never);
        const { runId } = await engine.execute('goes_past', {} as never);
        engine.unregisterFlow('gone');
        expect(await answer(runId!, 'fine')).toMatchObject({ success: true, unusedAnswer: { variables: ['answer'] } });
        expect(at()).toEqual(['after']);
        // CONTROL: an answer the called run did read is not named, though it failed on it.
        const read = (await engine.execute('caller', {} as never)).runId!;
        expect(await answer(read, 'bad')).not.toHaveProperty('unusedAnswer');
    });

    it('holds after a restart, on the pause as the store kept it', async () => {
        const { runId } = await engine.execute('batch', {} as never);
        engine = engineOver(store);
        const items = await store.list();
        await answer(items.find((r) => r.flowName === 'item')!.runId, 'bad');
        const next = (await store.list()).filter((r) => r.flowName === 'item');
        expect(next).toHaveLength(1);
        expect((await store.load(runId!))!.correlation).toBe(`map:${next[0]!.runId}`);
    });
});
