// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ILock, LockAcquireOptions, LockHandle } from '@objectstack/spec/contracts';
import { holdLease, leaseSlotKey } from './lease.js';
import { MemoryLock } from './memory/lock.js';
import { runLeaseContract } from './testing.js';

// The memory driver holds its locks in the instance, and one deployment on it is
// one process: two holders there share one instance. (Each kernel builds its own
// memory driver, so two kernels of one process do not see each other's leases.)
runLeaseContract('memory', async () => {
    const lock = new MemoryLock();
    return { a: lock, b: lock, close: () => lock.close() };
});

/** A lock whose handles renew as `renew` says, to drive the renewal outcomes. */
function scriptedLock(renew: (handle: { held: boolean }) => Promise<void>): {
    lock: ILock;
    released: string[];
    acquired: Array<{ key: string; opts?: LockAcquireOptions }>;
} {
    const released: string[] = [];
    const acquired: Array<{ key: string; opts?: LockAcquireOptions }> = [];
    let fence = 0n;
    const lock: ILock = {
        async acquire(key, opts) {
            acquired.push({ key, opts });
            const state = { held: true };
            const handle: LockHandle = {
                key,
                fencingToken: ++fence,
                isHeld: () => state.held,
                renew: () => renew(state),
                async release() {
                    state.held = false;
                    released.push(key);
                },
            };
            return handle;
        },
        async withLock() {
            throw new Error('not used');
        },
        async close() {},
    };
    return { lock, released, acquired };
}

describe('holdLease', () => {
    it('spells slot keys: the key itself for one slot, key#i for more', () => {
        expect(leaseSlotKey('k', 0, 1)).toBe('k');
        expect(leaseSlotKey('k', 0, 2)).toBe('k#0');
        expect(leaseSlotKey('k', 1, 2)).toBe('k#1');
    });

    it('refuses a key, ttlMs, slots or waitMs it cannot hold', async () => {
        const lock = new MemoryLock();
        await expect(holdLease(lock, '', { ttlMs: 10 })).rejects.toThrow(TypeError);
        await expect(holdLease(lock, 'k', { ttlMs: 0 })).rejects.toThrow(/ttlMs/);
        await expect(holdLease(lock, 'k', { ttlMs: Number.NaN })).rejects.toThrow(/ttlMs/);
        await expect(holdLease(lock, 'k', { ttlMs: 2 ** 31 })).rejects.toThrow(RangeError);
        await expect(holdLease(lock, 'k', { ttlMs: 10, slots: 0 })).rejects.toThrow(/slots/);
        await expect(holdLease(lock, 'k', { ttlMs: 10, slots: 1.5 })).rejects.toThrow(/slots/);
        await expect(holdLease(lock, 'k', { ttlMs: 10, waitMs: -1 })).rejects.toThrow(/waitMs/);
        // The spelling of another key's slot: `a` at two slots holds `a#0`.
        await expect(holdLease(lock, 'a#0', { ttlMs: 10 })).rejects.toThrow(/slot/);
        await expect(holdLease(lock, 'a#12', { ttlMs: 10, slots: 2 })).rejects.toThrow(TypeError);
        await lock.close();
    });

    it('asks each slot fail-fast with the lease TTL and the call context', async () => {
        const { lock, acquired } = scriptedLock(async () => {});
        const lease = await holdLease(lock, 'k', { ttlMs: 900, slots: 3, ctx: { traceId: 't' } });
        expect(lease?.slot).toBe(0);
        expect(acquired).toEqual([{ key: 'k#0', opts: { ttlMs: 900, waitMs: 0, ctx: { traceId: 't' } } }]);
        await lease!.release();
    });

    it('carries the fencing token of the acquisition', async () => {
        const lock = new MemoryLock();
        const first = await holdLease(lock, 'k', { ttlMs: 1_000 });
        await first!.release();
        const second = await holdLease(lock, 'k', { ttlMs: 1_000 });
        expect(second!.fencingToken).toBeGreaterThan(first!.fencingToken);
        await second!.release();
        await lock.close();
    });

    it('lets a store error through: no slot is proven held', async () => {
        const lock: ILock = {
            acquire: async () => { throw new Error('store unreachable'); },
            withLock: async () => null,
            close: async () => {},
        };
        await expect(holdLease(lock, 'k', { ttlMs: 100 })).rejects.toThrow('store unreachable');
    });

    describe('on a stepped clock', () => {
        // The renewal beat, the deadline and the lease's clock (performance.now)
        // all run on fake timers here: each case steps the clock past the
        // instants it reads, so a loaded runner cannot delay a beat past an
        // assertion (#42500).
        beforeEach(() => {
            vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
        });
        afterEach(() => {
            vi.useRealTimers();
        });

        it('reports a lease lost once, when a renewal answers "not held", and frees it', async () => {
            const { lock, released } = scriptedLock(async (state) => {
                state.held = false;
                throw new Error('no longer held');
            });
            const onLost = vi.fn();
            const onRenewError = vi.fn();
            const lease = await holdLease(lock, 'k', { ttlMs: 30, onLost, onRenewError });
            // The first beat (ttlMs / 3 = 10 ms) is answered "not held".
            await vi.advanceTimersByTimeAsync(10);
            expect(lease!.isHeld()).toBe(false);
            expect(onLost).toHaveBeenCalledTimes(1);
            expect(onLost.mock.calls[0]![0]).toBe(lease);
            expect((onLost.mock.calls[0]![1] as Error).message).toBe('no longer held');
            expect(onRenewError).not.toHaveBeenCalled();
            expect(released).toEqual(['k']);
            // Past the deadline too: still reported once.
            await vi.advanceTimersByTimeAsync(60);
            expect(onLost).toHaveBeenCalledTimes(1);
            await lease!.release();
            expect(released).toEqual(['k']);
        });

        it('keeps a lease the store did not answer for, and renews again at the next beat', async () => {
            let calls = 0;
            const { lock } = scriptedLock(async () => {
                calls += 1;
                if (calls === 1) throw new Error('timeout');
            });
            const onLost = vi.fn();
            const onRenewError = vi.fn();
            const lease = await holdLease(lock, 'k', { ttlMs: 30, onLost, onRenewError });
            // First beat at 10 ms: the store does not answer.
            await vi.advanceTimersByTimeAsync(10);
            expect(calls).toBe(1);
            expect(onRenewError).toHaveBeenCalledTimes(1);
            expect((onRenewError.mock.calls[0]![1] as Error).message).toBe('timeout');
            expect(lease!.isHeld()).toBe(true);
            // Next beat at 20 ms, before the 30 ms deadline: renewed.
            await vi.advanceTimersByTimeAsync(10);
            expect(calls).toBe(2);
            // Well past the first deadline: the renewal moved it, the lease holds.
            await vi.advanceTimersByTimeAsync(45);
            expect(calls).toBeGreaterThanOrEqual(6);
            expect(onRenewError).toHaveBeenCalledTimes(1);
            expect(onLost).not.toHaveBeenCalled();
            expect(lease!.isHeld()).toBe(true);
            await lease!.release();
        });

        it('a throwing onRenewError neither rejects unhandled nor stops renewal', async () => {
            const unhandled: unknown[] = [];
            const listen = (reason: unknown) => { unhandled.push(reason); };
            process.on('unhandledRejection', listen);
            try {
                let calls = 0;
                const { lock } = scriptedLock(async () => {
                    calls += 1;
                    if (calls === 1) throw new Error('timeout');
                });
                const onRenewError = vi.fn(() => { throw new Error('caller bug'); });
                const lease = await holdLease(lock, 'k', { ttlMs: 150, onRenewError });
                // Beats at 50 and 100 ms: the first fails, its callback throws.
                await vi.advanceTimersByTimeAsync(50);
                expect(onRenewError).toHaveBeenCalledTimes(1);
                await vi.advanceTimersByTimeAsync(50);
                // The beat after the throwing callback still ran, and renewed.
                expect(calls).toBe(2);
                expect(lease!.isHeld()).toBe(true);
                await lease!.release();
                await vi.advanceTimersByTimeAsync(0);
                expect(unhandled).toEqual([]);
            } finally {
                process.off('unhandledRejection', listen);
            }
        });

        it('a throwing onLost does not reject unhandled', async () => {
            const unhandled: unknown[] = [];
            const listen = (reason: unknown) => { unhandled.push(reason); };
            process.on('unhandledRejection', listen);
            try {
                const { lock } = scriptedLock(async (state) => {
                    state.held = false;
                    throw new Error('no longer held');
                });
                const onLost = vi.fn(() => { throw new Error('caller bug'); });
                const lease = await holdLease(lock, 'k', { ttlMs: 30, onLost });
                await vi.advanceTimersByTimeAsync(10);
                expect(onLost).toHaveBeenCalledTimes(1);
                expect(lease!.isHeld()).toBe(false);
                await vi.advanceTimersByTimeAsync(0);
                expect(unhandled).toEqual([]);
            } finally {
                process.off('unhandledRejection', listen);
            }
        });

        it('reports a lease lost at its deadline when renewals hang, whatever the handle says', async () => {
            // The store never answers a renewal, and the handle keeps claiming it holds.
            const { lock, released } = scriptedLock(() => new Promise<void>(() => {}));
            const onLost = vi.fn();
            const lease = await holdLease(lock, 'k', { ttlMs: 60, onLost });
            expect(lease!.isHeld()).toBe(true);
            // Just before the deadline the lease still holds.
            await vi.advanceTimersByTimeAsync(59);
            expect(lease!.isHeld()).toBe(true);
            expect(onLost).not.toHaveBeenCalled();
            // At the deadline it is reported lost, once.
            await vi.advanceTimersByTimeAsync(1);
            expect(lease!.isHeld()).toBe(false);
            expect(onLost).toHaveBeenCalledTimes(1);
            expect((onLost.mock.calls[0]![1] as Error).message).toMatch(/deadline/);
            expect(released).toEqual(['k']);
        });

        it('stops renewing once released', async () => {
            const renew = vi.fn(async () => {});
            const { lock } = scriptedLock(renew);
            const lease = await holdLease(lock, 'k', { ttlMs: 30 });
            await vi.advanceTimersByTimeAsync(25);
            expect(renew).toHaveBeenCalledTimes(2);
            await lease!.release();
            await vi.advanceTimersByTimeAsync(60);
            expect(renew).toHaveBeenCalledTimes(2);
            expect(lease!.isHeld()).toBe(false);
        });
    });

    it('reads its own deadline in isHeld(), before its timer can fire', async () => {
        // The handle keeps claiming it holds and no renewal is confirmed.
        const { lock } = scriptedLock(() => new Promise<void>(() => {}));
        const lease = await holdLease(lock, 'k', { ttlMs: 40 });
        // Block the event loop past the deadline: no timer runs meanwhile.
        const until = performance.now() + 70;
        while (performance.now() < until) { /* stalled process */ }
        expect(lease!.isHeld()).toBe(false);
        await lease!.release();
    });

    it('answers null after waitMs when no slot frees', async () => {
        const lock = new MemoryLock();
        const held = await holdLease(lock, 'k', { ttlMs: 5_000 });
        const started = Date.now();
        expect(await holdLease(lock, 'k', { ttlMs: 5_000, waitMs: 80 })).toBeNull();
        expect(Date.now() - started).toBeGreaterThanOrEqual(70);
        await held!.release();
        await lock.close();
    });
});
