// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#43185] `getSuspendedScreen(runId, { strict: true })` throws when the store
 * cannot be read, on the run's own row and on the row of a run it called. A
 * resume door reads an answer's record ids against this screen, so neither a
 * missing screen nor the caller's own older one may stand in for an outage.
 * The default read still degrades to `null` (`suspended-screen-durability`).
 */

import { describe, it, expect } from 'vitest';

import { AutomationEngine } from './engine.js';
import { registerScreenNodes } from './builtin/screen-nodes.js';
import { registerSubflowNode } from './builtin/subflow-node.js';
import { InMemorySuspendedRunStore } from './suspended-run-store.js';

function silentLogger() {
    return { info() {}, warn() {}, error() {}, debug() {}, child() { return silentLogger(); } } as any;
}

const flow = (name: string, steps: any[]) => {
    const path = ['start', ...steps.map((s) => s.id), 'end'];
    return {
        name, label: name, type: 'screen',
        nodes: [{ id: 'start', type: 'start', label: 'Start' }, ...steps, { id: 'end', type: 'end', label: 'End' }],
        edges: path.slice(1).map((target, i) => ({ id: `e${i}`, source: path[i], target })),
    } as any;
};
const screen = (id: string, field: string) => ({
    id, type: 'screen', label: id, config: { title: id, fields: [{ name: field, label: field, type: 'text' }] },
});

/** The strict read's refusal: the engine's code for the outage, the store's own failure as its cause. */
const UNREAD = { code: 'STORE_UNAVAILABLE', status: 503, cause: { message: 'sqlite: database is locked' } };

/** A store whose `load` throws for the ids in `down`. */
class FlakyStore extends InMemorySuspendedRunStore {
    readonly down = new Set<string>();
    override async load(runId: string) {
        if (this.down.has(runId)) throw new Error('sqlite: database is locked');
        return super.load(runId);
    }
}

function rig() {
    const store = new FlakyStore();
    const engine = new AutomationEngine(silentLogger(), store);
    const ctx = { logger: silentLogger() } as any;
    registerScreenNodes(engine, ctx);
    registerSubflowNode(engine, ctx);
    engine.registerFlow('wizard', flow('wizard', [screen('first', 'a'), screen('second', 'b')]));
    engine.registerFlow('caller', flow('caller', [
        { id: 'call', type: 'subflow', label: 'Call', config: { flowName: 'wizard' } },
    ]));
    return { store, engine };
}

describe('[#43185] a strict read of the paused screen', () => {
    it('throws STORE_UNAVAILABLE where the default read answers `null` for, and agrees with it otherwise', async () => {
        const { store, engine } = rig();
        const { runId } = await engine.execute('wizard');
        expect(await engine.getSuspendedScreen(runId!, { strict: true })).toMatchObject({ nodeId: 'first' });

        store.down.add(runId!);
        await expect(engine.getSuspendedScreen(runId!, { strict: true })).rejects.toMatchObject(UNREAD);
        expect(await engine.getSuspendedScreen(runId!)).toBeNull();

        // A run nobody holds is an answer, not an outage.
        expect(await engine.getSuspendedScreen('run_none', { strict: true })).toBeNull();
    });

    it('throws when the CALLED run cannot be read, where the default read falls back to the screen the call first paused at', async () => {
        const { store, engine } = rig();
        const { runId } = await engine.execute('caller');
        const child = (await store.list()).find((run) => run.runId !== runId)!.runId;
        await engine.resume(child, { variables: { a: 'x' } });
        expect(await engine.getSuspendedScreen(runId!, { strict: true })).toMatchObject({ nodeId: 'second' });

        store.down.add(child);
        await expect(engine.getSuspendedScreen(runId!, { strict: true })).rejects.toMatchObject(UNREAD);
        expect(await engine.getSuspendedScreen(runId!)).toMatchObject({ nodeId: 'first' });
    });
});
