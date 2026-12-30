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

/** How often a wait reads the tally again. */
const TICK_MS = 250;
/** How long the `app:seeded` handlers get once every source has settled. */
const FOLLOW_UP_MS = 10_000;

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
 * stops first, by a shutdown or a failed boot, so nothing is armed on it.
 *
 * It normally ends on `app:seeded`, after the handlers registered before the
 * first caller asked. One registered later (who binds the seeded members, on
 * `os serve`) may still be at work. A handler that throws or never returns ends
 * that hook early, so the tally is read as well: work on a clock must not depend
 * on what else listens.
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
        let over = false;
        let settledFor = 0;
        const end = (seeded: boolean): void => {
            if (over) return;
            over = true;
            clearInterval(tick);
            // A source declared later gets a wait of its own.
            waits.delete(now.service);
            if (seeded) resolve();
        };
        const stopped = (): boolean => ctx.getKernel?.()?.isRunning?.() === false;
        const read = (): number => inFlight(ctx)?.count ?? 0;
        const tick = setInterval(() => {
            if (stopped()) return end(false);
            settledFor = read() === 0 ? settledFor + TICK_MS : 0;
            if (settledFor >= FOLLOW_UP_MS) end(true);
        }, TICK_MS);
        tick.unref?.();
        ctx.hook('kernel:shutdown', () => end(false));
        // A source settles before it announces, so the last one reads zero here.
        ctx.hook('app:seeded', () => {
            if (read() === 0) end(!stopped());
        });
    });
    waits.set(now.service, wait);
    return wait;
}
