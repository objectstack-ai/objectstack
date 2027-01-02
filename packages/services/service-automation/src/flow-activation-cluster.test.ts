// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0126 §7.2, objectstack#48342] A packaged flow switched on one replica
 * takes effect on every replica: several `AutomationEngine`s over ONE ledger,
 * each with its own trigger, joined by a bus that delivers every publish to
 * every subscriber. The control, a replica that is not attached, keeps running
 * the flow: the convergence is the lane's doing, not shared state.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import type { IPubSub, PubSubHandler } from '@objectstack/spec/contracts';
import { AutomationEngine } from './engine.js';
import type { FlowTrigger, FlowTriggerBinding } from './engine.js';
import { InMemoryFlowActivationStore } from './flow-activation-store.js';

const flush = async () => { for (let i = 0; i < 5; i++) await new Promise<void>((r) => { setTimeout(r, 0); }); };

const detachers: Array<() => void> = [];
afterEach(() => { for (const d of detachers.splice(0)) d(); });

function sharedBus(): IPubSub {
    const handlers = new Set<PubSubHandler<any>>();
    return {
        async publish(channel, payload) {
            for (const h of [...handlers]) setTimeout(() => void h({ channel, payload, publishedAt: 0 } as never), 0);
        },
        subscribe(_channel, handler) {
            handlers.add(handler as PubSubHandler<any>);
            return () => { handlers.delete(handler as PubSubHandler<any>); };
        },
        async close() {},
    };
}

function flow(name: string, call?: string, extra: Record<string, unknown> = {}) {
    return {
        name,
        label: name,
        type: 'autolaunched',
        _packageId: 'crm',
        nodes: [
            { id: 'start', type: 'start', label: 'Start', config: { objectName: 'lead', triggerType: 'record-after-create' } },
            ...(call ? [{ id: 'call', type: 'subflow', label: 'Call', config: { flowName: call } }] : []),
            { id: 'end', type: 'end', label: 'End' },
        ],
        edges: call
            ? [{ id: 'e1', source: 'start', target: 'call' }, { id: 'e2', source: 'call', target: 'end' }]
            : [{ id: 'e1', source: 'start', target: 'end' }],
        ...extra,
    };
}

function replica(store: InMemoryFlowActivationStore, flows: Array<ReturnType<typeof flow>>) {
    const logger: any = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
    logger.child = () => logger;
    const engine = new AutomationEngine(logger);
    engine.setPackagedFlowSource((name) => (flows.some((f) => f.name === name) ? 'crm' : undefined));
    engine.setFlowActivationStore(store);
    const bound = new Set<string>();
    const moves: string[] = [];
    engine.registerTrigger({
        type: 'record_change',
        start: (b: FlowTriggerBinding) => { bound.add(b.flowName); moves.push(`start ${b.flowName}`); },
        stop: (name: string) => { bound.delete(name); moves.push(`stop ${name}`); },
    } as unknown as FlowTrigger);
    for (const f of flows) engine.registerFlow(f.name, f as never, { source: 'package', packageId: 'crm' });
    moves.length = 0;
    const runs = async (name: string) => (await engine.execute(name)).success;
    return { engine, bound, moves, runs, attach: (bus: IPubSub, node: string) => { detachers.push(engine.attachFlowActivationPubSub(bus, node)); } };
}

describe('a packaged flow switched on one of three replicas', () => {
    it('⭐ stops, then runs again, on all three; a replica that is not attached keeps its old state', async () => {
        const store = new InMemoryFlowActivationStore({ addressing: 'package-and-name' });
        const bus = sharedBus();
        const [a, b, c, control] = [1, 2, 3, 4].map(() => replica(store, [flow('welcome'), flow('other')]));
        a!.attach(bus, 'a');
        b!.attach(bus, 'b');
        c!.attach(bus, 'c');
        await flush();

        await a!.engine.toggleFlow('welcome', false);
        await flush();
        for (const r of [a!, b!, c!]) {
            expect(await r.runs('welcome')).toBe(false);
            expect([...r.bound]).toEqual(['other']);
            // Only the flow that was switched is touched.
            expect(r.moves).toEqual(['stop welcome']);
        }
        expect(await control!.runs('welcome')).toBe(true);
        expect(control!.bound.has('welcome')).toBe(true);

        await b!.engine.toggleFlow('welcome', true);
        await flush();
        for (const r of [a!, b!, c!]) {
            expect(await r.runs('welcome')).toBe(true);
            expect(r.bound.has('welcome')).toBe(true);
        }
    });

    it('a switch thrown between the boot read and the attach is read on attach', async () => {
        const store = new InMemoryFlowActivationStore({ addressing: 'package-and-name' });
        const bus = sharedBus();
        const late = replica(store, [flow('welcome')]);
        await late.engine.hydrateFlowActivations();
        await store.setActive({ name: 'welcome', packageId: 'crm', active: false });
        late.attach(bus, 'late');
        await flush();
        expect(late.bound.has('welcome')).toBe(false);
    });

    it('a flow its package ships off, switched on elsewhere, is armed here; a deleted row restores the default', async () => {
        const store = new InMemoryFlowActivationStore({ addressing: 'package-and-name' });
        const bus = sharedBus();
        const a = replica(store, [flow('beta', undefined, { defaultActive: false })]);
        const b = replica(store, [flow('beta', undefined, { defaultActive: false })]);
        a.attach(bus, 'a');
        b.attach(bus, 'b');
        await flush();
        expect(b.bound.has('beta')).toBe(false);

        await a.engine.toggleFlow('beta', true);
        await flush();
        expect(b.bound.has('beta')).toBe(true);

        vi.spyOn(store, 'list').mockResolvedValue([]);
        await b.engine.resyncFlowActivationPubSub();
        expect(b.bound.has('beta')).toBe(false);
    });

    it('a caller held back by a switched-off subflow is armed here once the subflow is switched on elsewhere', async () => {
        const store = new InMemoryFlowActivationStore({ addressing: 'package-and-name' });
        await store.setActive({ name: 'child', packageId: 'crm', active: false });
        const bus = sharedBus();
        const flows = () => [flow('child'), flow('parent', 'child')];
        const a = replica(store, flows());
        const b = replica(store, flows());
        for (const r of [a, b]) await r.engine.hydrateFlowActivations();
        a.attach(bus, 'a');
        b.attach(bus, 'b');
        await flush();
        expect([...b.bound]).toEqual([]);

        await a.engine.toggleFlow('child', true);
        await flush();
        expect([...b.bound].sort()).toEqual(['child', 'parent']);
    });

    it('a read under way when the replica shuts down starts and stops nothing', async () => {
        const store = new InMemoryFlowActivationStore({ addressing: 'package-and-name' });
        const bus = sharedBus();
        const r = replica(store, [flow('welcome')]);
        await store.setActive({ name: 'welcome', packageId: 'crm', active: false });
        const detach = r.engine.attachFlowActivationPubSub(bus, 'r');
        detach();
        await flush();
        expect(r.moves).toEqual([]);
    });
});
