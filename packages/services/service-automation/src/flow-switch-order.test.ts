// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [ADR-0126 §7.2, §7.3] Two switches of one engine's flows sent together: the
// stored row, the running state and the trigger end on the same switch, and
// the subflow guard cannot be passed from both ends at once.
//
// `LateAnswerStore` commits writes in call order and answers the first of them
// last, which is what a pooled MySQL or Postgres does to two writes in flight.

import { describe, it, expect, vi } from 'vitest';
import { AutomationEngine } from './engine.js';
import type { FlowActivationRow, FlowTrigger, FlowTriggerBinding } from './engine.js';
import { InMemoryFlowActivationStore } from './flow-activation-store.js';
import { FlowSwitchOrder } from './flow-switch-order.js';
import { withLoaderSetFromPull } from './loader-set.test-support.js';

const pause = (ms: number) => new Promise<void>((resolve) => { setTimeout(resolve, ms); });

/** Commits at once; the first write's answer arrives after every later one's. */
class LateAnswerStore extends InMemoryFlowActivationStore {
    writes: FlowActivationRow[] = [];
    inFlight = 0;
    mostInFlight = 0;
    /** The next write throws, and commits nothing. */
    failNext = false;

    override async setActive(row: FlowActivationRow, options?: Parameters<InMemoryFlowActivationStore['setActive']>[1]): Promise<void> {
        const first = this.writes.length === 0;
        this.writes.push(row);
        this.mostInFlight = Math.max(this.mostInFlight, ++this.inFlight);
        try {
            if (this.failNext) {
                this.failNext = false;
                await pause(5);
                throw new Error('ledger unreachable');
            }
            await super.setActive(row, options);
            await pause(first ? 20 : 1);
        } finally {
            this.inFlight--;
        }
    }
}

function silentLogger(): any {
    const l: any = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
    l.child = () => l;
    return l;
}

function flowBody(name: string, call?: string) {
    return {
        name,
        label: name,
        type: 'autolaunched',
        nodes: [
            { id: 'start', type: 'start', label: 'Start', config: { objectName: 'lead', triggerType: 'record-after-create' } },
            ...(call ? [{ id: 'call', type: 'subflow', label: 'Call', config: { flowName: call } }] : []),
            { id: 'end', type: 'end', label: 'End' },
        ],
        edges: call
            ? [{ id: 'e1', source: 'start', target: 'call' }, { id: 'e2', source: 'call', target: 'end' }]
            : [{ id: 'e1', source: 'start', target: 'end' }],
    };
}

const packaged = (name: string, call?: string) => ({ ...flowBody(name, call), _packageId: 'crm' });

function recordTrigger() {
    const bound = new Set<string>();
    const trigger = {
        type: 'record_change',
        start: (binding: FlowTriggerBinding) => { bound.add(binding.flowName); },
        stop: (flowName: string) => { bound.delete(flowName); },
    } as unknown as FlowTrigger;
    return { trigger, bound };
}

function setup() {
    const engine = withLoaderSetFromPull(new AutomationEngine(silentLogger()));
    const store = new LateAnswerStore();
    engine.setFlowActivationStore(store);
    const { trigger, bound } = recordTrigger();
    engine.registerTrigger(trigger);
    return { engine, store, bound };
}

const stored = async (store: InMemoryFlowActivationStore, name: string) =>
    (await store.list()).filter((row) => row.name === name).map((row) => row.active);
const running = (engine: AutomationEngine, name: string) =>
    engine.getFlowRuntimeStates().find((state) => state.name === name)?.enabled;

describe('two opposite switches of one flow sent together', () => {
    for (const [first, second] of [[true, false], [false, true]] as const) {
        it(`${first ? 'on then off' : 'off then on'}: the row, the running state and the trigger end on the later one`, async () => {
            const { engine, store, bound } = setup();
            engine.registerFlow('welcome', packaged('welcome'));

            await Promise.all([engine.toggleFlow('welcome', first), engine.toggleFlow('welcome', second)]);

            expect(await stored(store, 'welcome')).toEqual([second]);
            expect(running(engine, 'welcome')).toBe(second);
            expect((await engine.execute('welcome')).success).toBe(second);
            expect(bound.has('welcome')).toBe(second);
            // Two writes that find no row must not both insert one.
            expect(store.mostInFlight).toBe(1);
        });
    }

    it('a failed write reaches its own caller only, and the switch behind it still lands', async () => {
        const { engine, store } = setup();
        engine.registerFlow('welcome', packaged('welcome'));
        store.failNext = true;

        const [failed, landed] = await Promise.allSettled([
            engine.toggleFlow('welcome', true),
            engine.toggleFlow('welcome', false),
        ]);

        expect(failed).toMatchObject({ status: 'rejected', reason: { message: 'ledger unreachable' } });
        expect(landed.status).toBe('fulfilled');
        expect(await stored(store, 'welcome')).toEqual([false]);
        expect(running(engine, 'welcome')).toBe(false);
    });

    it('a flow withdrawn while its switch waits is not found at its turn, and gets no row', async () => {
        const { engine, store } = setup();
        engine.registerFlow('welcome', packaged('welcome'));
        engine.registerFlow('other', packaged('other'));

        const ahead = engine.toggleFlow('other', false);
        const waiting = engine.toggleFlow('welcome', false);
        engine.withdrawFlow('welcome');

        await ahead;
        await expect(waiting).rejects.toThrow("Flow 'welcome' not found");
        expect(await stored(store, 'welcome')).toEqual([]);
    });
});

describe('the subflow guard (ADR-0126 §7.3) under two switches sent together', () => {
    it('switching the caller on and its subflow off: the second is refused by what the first did', async () => {
        const { engine, store } = setup();
        engine.registerFlow('step', packaged('step'));
        engine.registerFlow('process', packaged('process', 'step'));
        await engine.toggleFlow('process', false);
        store.writes = [];

        const [callerOn, stepOff] = await Promise.allSettled([
            engine.toggleFlow('process', true),
            engine.toggleFlow('step', false),
        ]);

        expect(callerOn.status).toBe('fulfilled');
        expect(stepOff).toMatchObject({ status: 'rejected', reason: { code: 'DELETE_RESTRICTED', status: 409 } });
        expect(store.writes.map((row) => row.name)).toEqual(['process']);
        expect([running(engine, 'process'), running(engine, 'step')]).toEqual([true, true]);
    });

    it('the other way round: the caller is refused onto the subflow just switched off', async () => {
        const { engine, store } = setup();
        engine.registerFlow('step', packaged('step'));
        engine.registerFlow('process', packaged('process', 'step'));
        await engine.toggleFlow('process', false);
        store.writes = [];

        const [stepOff, callerOn] = await Promise.allSettled([
            engine.toggleFlow('step', false),
            engine.toggleFlow('process', true),
        ]);

        expect(stepOff.status).toBe('fulfilled');
        expect(callerOn).toMatchObject({ status: 'rejected', reason: { code: 'RESOURCE_CONFLICT', status: 409 } });
        expect(store.writes.map((row) => row.name)).toEqual(['step']);
        expect([running(engine, 'process'), running(engine, 'step')]).toEqual([false, false]);
    });
});

describe('a switch under way when a second package brings a flow of the same name', () => {
    it('the row naming no package is not bound back to off over the switch that has just taken it over', async () => {
        const engine = new AutomationEngine(silentLogger());
        const holders = new Set<string>();
        engine.setPackagedFlowSource((_name, packageId) => {
            if (packageId !== undefined) return holders.has(packageId) ? packageId : undefined;
            return holders.size === 1 ? [...holders][0] : undefined;
        });
        const ship = (packageId: string) => {
            holders.add(packageId);
            engine.registerFlow('welcome', flowBody('welcome'), { source: 'package', packageId, holder: packageId });
        };
        const { trigger, bound } = recordTrigger();
        engine.registerTrigger(trigger);
        const store = new LateAnswerStore();
        await InMemoryFlowActivationStore.prototype.setActive.call(store, { name: 'welcome', active: false });
        engine.setFlowActivationStore(store);
        ship('alpha');
        await engine.hydrateFlowActivations();
        engine.sealFlowHolders();

        const on = engine.toggleFlow('welcome', true);
        ship('beta');
        await on;
        await engine.flowActivationBinds();

        expect(await store.list()).toEqual([{ name: 'welcome', packageId: 'alpha', active: true }]);
        expect(engine.getFlowRuntimeStates().map((s) => [s.packageId, s.enabled, s.bound]).sort()).toEqual([
            ['alpha', true, true],
            ['beta', true, true],
        ]);
        expect(bound.size).toBe(2);
    });
});

describe('FlowSwitchOrder', () => {
    it('starts a task in the same call when none is running, and the next only once it has settled', async () => {
        const order = new FlowSwitchOrder();
        const seen: string[] = [];
        const task = (label: string, ms: number) => async () => {
            seen.push(`${label} starts`);
            await pause(ms);
            seen.push(`${label} ends`);
            return label;
        };

        const first = order.run(task('a', 10));
        expect(seen).toEqual(['a starts']);
        const second = order.run(task('b', 1));

        expect(await Promise.all([first, second])).toEqual(['a', 'b']);
        expect(seen).toEqual(['a starts', 'a ends', 'b starts', 'b ends']);
    });
});
