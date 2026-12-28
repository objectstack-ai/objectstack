// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A resumed run acts for the request that resumed it. The session that admitted
 * that request (`admitted-session.ts`, `@objectstack/core`) is what the hooks of
 * the run's further writes are given, never the session of the request that
 * started the run. A resume no session made brings none.
 */

import { describe, expect, it } from 'vitest';
import { admittedSessionOf } from '@objectstack/core';
import { defineActionDescriptor } from '@objectstack/spec/automation';
import { registerMapNode } from './builtin/map-node.js';
import { registerSubflowNode } from './builtin/subflow-node.js';
import { registerWaitNode } from './builtin/wait-node.js';
import { AutomationEngine } from './engine.js';
import { resolveRunDataContext } from './runtime-identity.js';
import { InMemorySuspendedRunStore } from './suspended-run-store.js';

const line = (name: string, ...nodes: Array<[id: string, type: string, config?: unknown]>) => ({
    name, label: name, type: 'autolaunched',
    nodes: nodes.map(([id, type, config]) => ({ id, type, label: id, ...(config ? { config } : {}) })),
    edges: nodes.slice(1).map(([id], i) => ({ id: `e${i}`, source: nodes[i]![0], target: id })),
});

const by = (sessionId: string) => ({ [Symbol.for('objectstack.core.admittedSession')]: { sessionId, userId: 'u1' } });

/** How the store of paused runs answers: none at all, one that works, one whose saves fail (the run stays in memory). */
const STORES = {
    'no store': () => undefined,
    'a store': () => new InMemorySuspendedRunStore(),
    'a store whose save fails': () => Object.assign(new InMemorySuspendedRunStore(), { save: async () => { throw new Error('store down'); } }),
};

function boot(store: InMemorySuspendedRunStore | undefined) {
    const logger: Record<string, unknown> = { info() {}, warn() {}, error() {}, debug() {}, child: () => logger };
    const engine = new AutomationEngine(logger as never, store);
    /** For each step that ran: the session its writes are made for. */
    const ran: Array<[step: string, sessionId: string | undefined]> = [];
    /** The wake-ups the wait steps scheduled. */
    const timers: Array<() => Promise<unknown>> = [];
    const job = { schedule: async (_name: string, _at: unknown, wake: () => Promise<unknown>) => { timers.push(wake); }, cancel: async () => {} };
    const ctx = { logger, getService(name: string) { if (name === 'job') return job; throw new Error('none'); } } as never;
    registerSubflowNode(engine, ctx);
    registerMapNode(engine, ctx);
    registerWaitNode(engine, ctx);
    engine.registerNodeExecutor({
        type: 'ask',
        descriptor: defineActionDescriptor({ type: 'ask', version: '1.0.0', name: 'ask', supportsPause: true, resumeAuthority: 'any' }),
        async execute(node: { id: string }) { return { success: true, suspend: true, correlation: `ask:${node.id}` }; },
    } as never);
    engine.registerNodeExecutor({
        type: 'step',
        descriptor: defineActionDescriptor({ type: 'step', version: '1.0.0', name: 'step' }),
        async execute(node: { id: string }, _variables: unknown, context: never) {
            ran.push([node.id, admittedSessionOf(resolveRunDataContext(context))?.sessionId]);
            return { success: true };
        },
    } as never);
    engine.registerFlow('asks', line('asks', ['start', 'start'], ['before', 'step'], ['one', 'ask'], ['between', 'step'], ['two', 'ask'], ['after', 'step'], ['end', 'end']) as never);
    engine.registerFlow('calls', line('calls', ['start', 'start'], ['call', 'subflow', { flowName: 'asks' }], ['called', 'step'], ['end', 'end']) as never);
    engine.registerFlow('item', line('item', ['start', 'start'], ['before', 'step'], ['one', 'ask'], ['after', 'step'], ['end', 'end']) as never);
    engine.registerFlow('batch', line('batch', ['start', 'start'], ['each', 'map', { flowName: 'item', collection: [1, 2] }], ['mapped', 'step'], ['end', 'end']) as never);
    engine.registerFlow('sleeps', line('sleeps', ['start', 'start'], ['before', 'step'], ['sleep', 'wait', { eventType: 'timer', timerDuration: 'PT1H' }], ['after', 'step'], ['end', 'end']) as never);
    return { engine, ran, timers };
}

describe.each(Object.entries(STORES))('a run paused with %s', (_label, store) => {
    it('goes on with the session of each resume, and with none when no session resumed it', async () => {
        const { engine, ran } = boot(store());
        const { runId } = await engine.execute('asks', { userId: 'u1', ...by('starter') } as never);
        await engine.resume(runId!, { ...by('resumer') } as never);
        await engine.resume(runId!, {});
        expect(ran).toEqual([['before', 'starter'], ['between', 'resumer'], ['after', undefined]]);
    });

    it('a called run hands the session of its last resume to the run that called it', async () => {
        const { engine, ran } = boot(store());
        const { runId } = await engine.execute('calls', { userId: 'u1', ...by('starter') } as never);
        await engine.resume(runId!, { ...by('first') } as never);
        await engine.resume(runId!, { ...by('last') } as never);
        expect(ran).toEqual([['before', 'starter'], ['between', 'first'], ['after', 'last'], ['called', 'last']]);
    });

    it('and the same when the called run itself is resumed', async () => {
        const { engine, ran } = boot(store());
        await engine.execute('calls', { userId: 'u1', ...by('starter') } as never);
        const child = () => engine.listSuspendedRuns().find((run) => run.nodeId === 'one' || run.nodeId === 'two')!.runId;
        await engine.resume(child(), { ...by('first') } as never);
        await engine.resume(child(), { ...by('last') } as never);
        expect(ran[ran.length - 1]).toEqual(['called', 'last']);
    });

    it('the next items of a batch, and the batch itself, go on with the session that ended the item before', async () => {
        const { engine, ran } = boot(store());
        await engine.execute('batch', { userId: 'u1', ...by('starter') } as never);
        const item = () => engine.listSuspendedRuns().find((run) => run.nodeId === 'one')!.runId;
        await engine.resume(item(), { ...by('first') } as never);
        await engine.resume(item(), { ...by('last') } as never);
        expect(ran).toEqual([['before', 'starter'], ['after', 'first'], ['before', 'first'], ['after', 'last'], ['mapped', 'last']]);
    });

    it('a timer brings no session', async () => {
        const { engine, ran, timers } = boot(store());
        await engine.execute('sleeps', { userId: 'u1', ...by('starter') } as never);
        expect(timers).toHaveLength(1);
        await timers[0]!();
        expect(ran).toEqual([['before', 'starter'], ['after', undefined]]);
    });
});
