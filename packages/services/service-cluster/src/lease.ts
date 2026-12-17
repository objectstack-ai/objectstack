// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `holdLease` — a limit that holds across processes, built on the cluster
 * lock (`IClusterService.lock`).
 *
 * A host that bounds work ("2 at a time per environment", "1 per agent",
 * "one pending per record", "100 an hour") keeps that bound in process memory
 * only as long as one process does the work. Under several replicas, and
 * during a kernel switch, each process holds its own count, so the bounds add
 * up. The cluster lock is the store every process already shares: a
 * `SET NX PX` on the Redis driver, which every kernel of every replica reaches.
 * (The memory driver keeps its locks in the kernel's own instance: one process,
 * one kernel's view. Two kernels of one process share nothing through it.)
 * What a host otherwise writes by hand on top of the lock is what this module
 * carries:
 *
 * - **Slots.** `slots: N` admits N holders of one key at a time: slot `i` is
 *   the lock key {@link leaseSlotKey}`(key, i, N)`, and a holder takes the
 *   first free one. `slots: 1` (the default) is the key itself.
 * - **Renewal while held.** The lease is renewed every `ttlMs / 3` until it is
 *   released, so a run longer than the TTL keeps its slot, and a process that
 *   dies stops renewing: its slot frees itself `ttlMs` after its last
 *   renewal. No sweep is needed for a dead holder.
 * - **Loss is reported, never guessed.** A renewal the store answers with "not
 *   held" (the TTL ran out between renewals, or the key was taken over) ends
 *   the lease: {@link HeldLease.isHeld} turns `false` and `onLost` is called
 *   once. A renewal the store does not answer (an outage) leaves the lease as
 *   the lock handle reports it and is retried at the next beat; `onRenewError`
 *   hears each failure. A holder that must not act without its slot reads
 *   `isHeld()` before acting.
 *
 * What it does not do: it never queues a waiter (a caller that cannot hold a
 * slot yet keeps its work and asks again, or passes `waitMs` to poll for one),
 * and it never decides for the caller what to do when a lease is lost.
 *
 * Driver-agnostic: it reads only the `ILock` contract, so a remote driver
 * certifies itself with `runLeaseContract` from `@objectstack/service-cluster/testing`.
 * See `content/docs/kernel/cluster.mdx` §7.5.
 */

import type {
    ClusterCallContext,
    ILock,
    LockHandle,
} from '@objectstack/spec/contracts';

/** How often a waiting {@link holdLease} asks the slots again, at most. */
const LEASE_POLL_MS = 50;

/** A lease held by {@link holdLease}: one slot of one key, renewed until released. */
export interface HeldLease {
    /** The key the lease was asked for (without the slot suffix). */
    readonly key: string;
    /** Which slot of the key this lease holds, `0` to `slots - 1`. */
    readonly slot: number;
    /** The slot's lock key: {@link leaseSlotKey}`(key, slot, slots)`. */
    readonly lockKey: string;
    /** The lock's fencing token for this acquisition (see `LockHandle.fencingToken`). */
    readonly fencingToken: bigint;
    /**
     * `true` while the lease holds its slot: not released, not reported lost,
     * and the lock handle still holds it.
     */
    isHeld(): boolean;
    /** Stop renewing and free the slot. Idempotent; never throws. */
    release(): Promise<void>;
}

/** Options of {@link holdLease}. */
export interface HoldLeaseOptions {
    /**
     * Lease length in ms: a holder that stops renewing (a dead process) frees
     * its slot this long after its last renewal. Renewed every `ttlMs / 3`
     * while held.
     */
    ttlMs: number;
    /** How many holders the key admits at once. A whole number, at least 1. Default 1. */
    slots?: number;
    /**
     * How long to keep asking when every slot is held, in ms. `0` (default)
     * asks each slot once and answers `null` at once.
     */
    waitMs?: number;
    /**
     * Called once when the lease was lost while held: a renewal answered "not
     * held". The slot may already be another holder's.
     */
    onLost?: (lease: HeldLease, cause: unknown) => void;
    /**
     * Called when a renewal failed while the lock handle still reports the
     * lease held (the store did not answer). The next beat renews again.
     */
    onRenewError?: (lease: HeldLease, error: unknown) => void;
    /** Context passed to the lock for logging / metrics. */
    ctx?: ClusterCallContext;
}

/**
 * The lock key of slot `slot` of `key` under `slots` slots: `key` itself for a
 * one-slot lease, `key#slot` otherwise. Every holder of `key` must ask with the
 * same `slots`: a holder asking for `slots: 1` and one asking for `slots: 2`
 * do not see each other.
 */
export function leaseSlotKey(key: string, slot: number, slots: number): string {
    return slots === 1 ? key : `${key}#${slot}`;
}

function assertOptions(key: string, opts: HoldLeaseOptions): number {
    if (typeof key !== 'string' || key.length === 0) {
        throw new TypeError('holdLease: the key must be a non-empty string.');
    }
    if (!Number.isFinite(opts.ttlMs) || opts.ttlMs <= 0) {
        throw new RangeError(`holdLease("${key}"): ttlMs must be a positive number of milliseconds.`);
    }
    const slots = opts.slots ?? 1;
    if (!Number.isInteger(slots) || slots < 1) {
        throw new RangeError(`holdLease("${key}"): slots must be a whole number, at least 1.`);
    }
    const waitMs = opts.waitMs ?? 0;
    if (!Number.isFinite(waitMs) || waitMs < 0) {
        throw new RangeError(`holdLease("${key}"): waitMs must be 0 or a positive number of milliseconds.`);
    }
    return slots;
}

/** One pass over the slots: the first one free, or `null`. A store error propagates. */
async function trySlots(
    lock: ILock,
    key: string,
    slots: number,
    opts: HoldLeaseOptions,
): Promise<{ handle: LockHandle; slot: number } | null> {
    for (let slot = 0; slot < slots; slot++) {
        const handle = await lock.acquire(leaseSlotKey(key, slot, slots), {
            ttlMs: opts.ttlMs,
            waitMs: 0,
            ...(opts.ctx ? { ctx: opts.ctx } : {}),
        });
        if (handle) return { handle, slot };
    }
    return null;
}

/**
 * Hold one slot of `key` on `lock`, renewed until released.
 *
 * Answers the lease, or `null` when every slot stayed held for `waitMs`. A
 * store that cannot be reached rejects (the caller cannot prove it holds a
 * slot, so it must not act as if it did).
 *
 * ```ts
 * const cluster = ctx.getService<IClusterService>('cluster');
 * const lease = await holdLease(cluster.lock, `ai-run:env:${env}`, { slots: 2, ttlMs: 30_000 });
 * if (!lease) return; // both slots busy: keep the run queued, ask again later
 * try {
 *   await run({ stillHeld: () => lease.isHeld() });
 * } finally {
 *   await lease.release();
 * }
 * ```
 */
export async function holdLease(
    lock: ILock,
    key: string,
    opts: HoldLeaseOptions,
): Promise<HeldLease | null> {
    const slots = assertOptions(key, opts);
    const deadline = Date.now() + (opts.waitMs ?? 0);
    let got = await trySlots(lock, key, slots, opts);
    while (!got && Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, Math.min(LEASE_POLL_MS, Math.max(1, deadline - Date.now()))));
        got = await trySlots(lock, key, slots, opts);
    }
    if (!got) return null;
    return keepRenewed(key, got.slot, slots, got.handle, opts);
}

function keepRenewed(
    key: string,
    slot: number,
    slots: number,
    handle: LockHandle,
    opts: HoldLeaseOptions,
): HeldLease {
    const periodMs = Math.max(1, Math.floor(opts.ttlMs / 3));
    let ended = false; // released, or reported lost
    let timer: ReturnType<typeof setTimeout> | undefined;

    const stop = (): void => {
        ended = true;
        if (timer) {
            clearTimeout(timer);
            timer = undefined;
        }
    };

    const lease: HeldLease = {
        key,
        slot,
        lockKey: leaseSlotKey(key, slot, slots),
        fencingToken: handle.fencingToken,
        isHeld: () => !ended && handle.isHeld(),
        async release(): Promise<void> {
            if (ended) return;
            stop();
            try {
                await handle.release();
            } catch {
                // The lease still lapses on its TTL.
            }
        },
    };

    const lost = (cause: unknown): void => {
        if (ended) return;
        stop();
        // Free the key if the store still has it as ours (the drivers' release
        // compares the holder), so a lease reported lost holds nothing.
        void handle.release().catch(() => {});
        opts.onLost?.(lease, cause);
    };

    const beat = async (): Promise<void> => {
        timer = undefined;
        if (ended) return;
        try {
            await handle.renew(opts.ttlMs);
        } catch (err) {
            if (ended) return;
            if (!handle.isHeld()) {
                lost(err);
                return;
            }
            opts.onRenewError?.(lease, err);
        }
        if (!ended) arm();
    };

    // Each beat is armed after the previous renewal settles, so a slow store
    // never stacks renewals; the timer never keeps a process alive on its own.
    const arm = (): void => {
        timer = setTimeout(() => {
            void beat();
        }, periodMs);
        timer.unref?.();
    };

    arm();
    return lease;
}
