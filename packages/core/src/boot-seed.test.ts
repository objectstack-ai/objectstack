// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { afterEach, describe, expect, it, vi } from 'vitest';
import { SEED_SETTLEMENT_SERVICE } from '@objectstack/spec/contracts';
import { bootSeedSettled } from './boot-seed.js';
import type { PluginContext } from './types.js';

function kernel(tally?: { inFlight: number; suppressed?: string[] }) {
    const hooks = new Map<string, Array<() => void>>();
    const service = tally && {
        snapshot: () => ({ pending: tally.inFlight + (tally.suppressed?.length ?? 0), inFlight: tally.inFlight, suppressed: tally.suppressed ?? [] }),
    };
    const state = { running: true };
    const ctx = {
        getKernel: () => ({ isRunning: () => state.running }),
        getService: (name: string) => {
            if (name !== SEED_SETTLEMENT_SERVICE || !service) throw new Error(`no ${name}`);
            return service;
        },
        hook: (name: string, handler: () => void) => { hooks.set(name, [...(hooks.get(name) ?? []), handler]); },
    } as unknown as PluginContext;
    return { ctx, fire: (name: string) => hooks.get(name)?.forEach((handler) => handler()), hooks, state };
}

/** Whether `wait` has resolved by now. */
async function resolved(wait: Promise<void>): Promise<boolean> {
    let done = false;
    void wait.then(() => { done = true; });
    await new Promise((resolve) => setImmediate(resolve));
    return done;
}

describe('bootSeedSettled', () => {
    afterEach(() => { vi.useRealTimers(); });

    it('answers undefined where nothing is loading: no seed pipeline, all settled, only suppressed sources', () => {
        expect(bootSeedSettled(kernel().ctx)).toBeUndefined();
        expect(bootSeedSettled(kernel({ inFlight: 0 }).ctx)).toBeUndefined();
        expect(bootSeedSettled(kernel({ inFlight: 0, suppressed: ['multi-tenant-replay'] }).ctx)).toBeUndefined();
    });

    it('resolves once the LAST source has settled, and then answers undefined', async () => {
        const tally = { inFlight: 2 };
        const { ctx, fire } = kernel(tally);
        const wait = bootSeedSettled(ctx)!;
        tally.inFlight = 1;
        fire('app:seeded');
        expect(await resolved(wait)).toBe(false);
        tally.inFlight = 0;
        fire('app:seeded');
        expect(await resolved(wait)).toBe(true);
        expect(bootSeedSettled(ctx)).toBeUndefined();
    });

    it('is one wait per kernel, however many ask', () => {
        const { ctx, hooks } = kernel({ inFlight: 1 });
        expect(bootSeedSettled(ctx)).toBe(bootSeedSettled(ctx));
        expect(hooks.get('app:seeded')).toHaveLength(1);
    });

    it('a source declared after that gets a wait of its own', async () => {
        const tally = { inFlight: 1 };
        const { ctx, fire } = kernel(tally);
        const first = bootSeedSettled(ctx);
        tally.inFlight = 0;
        fire('app:seeded');
        tally.inFlight = 1;
        const second = bootSeedSettled(ctx)!;
        expect(second).not.toBe(first);
        expect(await resolved(second)).toBe(false);
    });

    it('resolves without `app:seeded`, some seconds after the last source settled: another handler may have ended that hook', async () => {
        vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
        const tally = { inFlight: 1 };
        const wait = bootSeedSettled(kernel(tally).ctx)!;
        vi.advanceTimersByTime(60_000);
        expect(await resolved(wait), 'control: a source still writes').toBe(false);
        tally.inFlight = 0;
        vi.advanceTimersByTime(5_000);
        expect(await resolved(wait), 'the handlers of `app:seeded` get their time').toBe(false);
        vi.advanceTimersByTime(6_000);
        expect(await resolved(wait)).toBe(true);
        expect(vi.getTimerCount()).toBe(0);
    });

    it('starts those seconds again when another source starts in them', async () => {
        vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
        const tally = { inFlight: 1 };
        const wait = bootSeedSettled(kernel(tally).ctx)!;
        tally.inFlight = 0;
        vi.advanceTimersByTime(9_000);
        tally.inFlight = 1;
        vi.advanceTimersByTime(1_000);
        tally.inFlight = 0;
        vi.advanceTimersByTime(9_000);
        expect(await resolved(wait)).toBe(false);
        vi.advanceTimersByTime(1_000);
        expect(await resolved(wait)).toBe(true);
    });

    it('never resolves on a stopped kernel that no `app:seeded` reaches', async () => {
        vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
        const tally = { inFlight: 1 };
        const { ctx, state } = kernel(tally);
        const wait = bootSeedSettled(ctx)!;
        state.running = false;
        tally.inFlight = 0;
        vi.advanceTimersByTime(60_000);
        expect(await resolved(wait)).toBe(false);
        expect(vi.getTimerCount()).toBe(0);
    });

    it('never resolves on a kernel that stopped without a shutdown, as a failed boot does', async () => {
        vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
        const tally = { inFlight: 1 };
        const { ctx, fire, state } = kernel(tally);
        const wait = bootSeedSettled(ctx)!;
        state.running = false;
        tally.inFlight = 0;
        fire('app:seeded');
        vi.advanceTimersByTime(60_000);
        expect(await resolved(wait)).toBe(false);
        expect(vi.getTimerCount()).toBe(0);
    });

    it('never resolves once the kernel shuts down first', async () => {
        const tally = { inFlight: 1 };
        const { ctx, fire } = kernel(tally);
        const wait = bootSeedSettled(ctx)!;
        fire('kernel:shutdown');
        tally.inFlight = 0;
        fire('app:seeded');
        expect(await resolved(wait)).toBe(false);
    });
});
