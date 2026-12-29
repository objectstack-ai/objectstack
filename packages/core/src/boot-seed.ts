// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * When the boot's own seed has landed: what work on a clock waits for.
 *
 * A boot seed may outlast its budget (`OS_INLINE_SEED_BUDGET_MS`) and go on in
 * the background, and one that needs what `kernel:ready` creates starts after
 * it. Package-authored jobs and time-triggered flows are armed on
 * `kernel:ready`, so without this wait a job could run on half-loaded data.
 *
 * Read off the `seed-settlement` contract (`@objectstack/spec/contracts`):
 * only `inFlight` counts. A suppressed source (a per-organization replay, a
 * planning boot) writes nothing at this boot and never settles, so nobody
 * waits for it. Ask at `kernel:ready` or later: every source is declared in
 * `start()`, so before that an answer is not final.
 */
import { SEED_SETTLEMENT_SERVICE, type ISeedSettlementService } from '@objectstack/spec/contracts';
import type { PluginContext } from './types.js';

const waits = new WeakMap<object, Promise<void>>();

function inFlight(ctx: PluginContext): { service: ISeedSettlementService; count: number } | undefined {
    try {
        const service = ctx.getService<ISeedSettlementService>(SEED_SETTLEMENT_SERVICE);
        const count = service?.snapshot?.().inFlight;
        return typeof count === 'number' ? { service, count } : undefined;
    } catch {
        return undefined; // no seed pipeline on this kernel
    }
}

/**
 * `undefined` when no boot seed is still writing, so the caller goes on at
 * once. Else a promise that resolves once every one of them has settled,
 * loaded or failed. It never rejects, and it stays unresolved when the kernel
 * shuts down first, so nothing is armed on a kernel that is going away.
 *
 * ⛔ Never await it in a boot hook: a seed deferred to `kernel:bootstrapped`
 * starts only once every `kernel:ready` handler has returned.
 */
export function bootSeedSettled(ctx: PluginContext): Promise<void> | undefined {
    const now = inFlight(ctx);
    if (now === undefined || now.count === 0) return undefined;
    const known = waits.get(now.service);
    if (known) return known;
    const wait = new Promise<void>((resolve) => {
        let stopped = false;
        ctx.hook('kernel:shutdown', () => { stopped = true; });
        // A source settles before it announces, so the last one reads zero here.
        ctx.hook('app:seeded', () => {
            if (!stopped && inFlight(ctx)?.count === 0) resolve();
        });
    });
    waits.set(now.service, wait);
    return wait;
}
