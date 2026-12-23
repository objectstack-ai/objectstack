// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { randomUUID } from 'node:crypto';
import type { Redis } from 'ioredis';
import type {
    ILock,
    LockAcquireOptions,
    LockHandle,
} from '@objectstack/spec/contracts';
import { REDIS_COMMAND_TIMEOUT_MS } from './client.js';

const DEFAULT_TTL_MS = 15_000;
const POLL_INTERVAL_MS = 50;

/**
 * The least time a lock is held for while its token is fetched: the two
 * commands that follow the `SET`, each at its timeout, and a second to spare.
 * The caller's own TTL starts with the handle. If it ran from the `SET`, a
 * short one could end before the token arrives, and a free lock be refused.
 */
const CLAIM_MS = 2 * REDIS_COMMAND_TIMEOUT_MS + 1_000;

/**
 * How long a key's fence counter outlives the TTL of the last acquire that
 * asked for a token: one day. It bounds what an unused key costs Redis, not
 * the token order, which {@link NEXT_FENCE_SCRIPT} keeps across a lapse.
 */
const FENCE_IDLE_MS = 24 * 60 * 60 * 1000;

/**
 * Lua script for the next fencing token of a key: count up, and (re)arm the
 * counter's expiry (`ARGV[1]` ms) in the same round trip. An acquire never
 * shortens the expiry a longer lease armed, and a counter stored with none
 * (an earlier version of this driver never set one) gains one here.
 *
 * A counter that is absent (never used, or lapsed) starts from the server's
 * clock in microseconds, not from 1. A script takes longer than 1 us, so a
 * counter never runs ahead of the clock, and a restarted one is above every
 * token issued before it. A resource that remembers the highest token it has
 * seen therefore keeps accepting new holders and refusing old ones. What this
 * rests on is the server's clock: set back, between a lapse and the next
 * acquire, to before the key's last token was issued, it yields a lower token.
 *
 * The seed is joined as text and the token returned as text, so neither goes
 * through a Lua number (exact only to 2^53, which the clock reaches in 2255).
 * Writing after TIME needs script effects replication, the default since
 * Redis 5.
 */
const NEXT_FENCE_SCRIPT = `
if redis.call("EXISTS", KEYS[1]) == 0 then
    local now = redis.call("TIME")
    redis.call("SET", KEYS[1], now[1] .. string.format("%06d", tonumber(now[2])))
end
redis.call("INCR", KEYS[1])
if redis.call("PTTL", KEYS[1]) < tonumber(ARGV[1]) then
    redis.call("PEXPIRE", KEYS[1], ARGV[1])
end
return redis.call("GET", KEYS[1])
`;

/**
 * Lua script for safe release: only DEL when the value is the one our
 * acquire wrote. Prevents a delayed release from kicking out the
 * legitimate next holder.
 */
const RELEASE_SCRIPT = `
if redis.call("GET", KEYS[1]) == ARGV[1] then
    return redis.call("DEL", KEYS[1])
else
    return 0
end
`;

/**
 * Lua script for renew: PEXPIRE only when we still hold the lock.
 * Returns 1 on success, 0 if the lock was lost.
 */
const RENEW_SCRIPT = `
if redis.call("GET", KEYS[1]) == ARGV[1] then
    return redis.call("PEXPIRE", KEYS[1], ARGV[2])
else
    return 0
end
`;

export interface RedisLockOptions {
    client: Redis;
    /** Counter client for fencing-token allocation. Same Redis is fine. */
    counterClient?: Redis;
    keyPrefix?: string;
    defaultTtlMs?: number;
    /** Stable node id baked into lock values for debugging. */
    nodeId?: string;
}

/**
 * Redis-backed distributed lock with TTL fencing.
 *
 * Algorithm (single-instance Redis, NOT Redlock — adequate for
 * typical ObjectStack deployments with one Redis primary):
 *
 *   acquire = SET key {nodeId}:{uuid} NX PX …, then the token, then renew to ttl
 *   release = Lua: GET == expected ? DEL : 0
 *   renew   = Lua: GET == expected ? PEXPIRE : 0
 *
 * Fencing tokens come from a Redis counter (INCR on `{prefix}fence:{key}`).
 * A caller takes its token while it holds the lock, and is given the lock only
 * if it still holds it afterwards. So every token of an earlier holder was
 * taken before, and every token of a later one after: a later holder always
 * has the higher token. The lock and the counter need not share a script, a
 * client or a cluster slot for that.
 *
 * The counter expires one day after the TTL of the key's last
 * acquire, so a key nobody asks for leaves nothing behind; the next acquire
 * starts it again above every token it has issued.
 *
 * For multi-master Redis (Sentinel failover, etc.) consider switching to
 * a Redlock variant — not implemented yet.
 */
export class RedisLock implements ILock {
    private readonly client: Redis;
    private readonly counterClient: Redis;
    private readonly keyPrefix: string;
    private readonly defaultTtlMs: number;
    private readonly nodeId: string;
    private closed = false;

    constructor(opts: RedisLockOptions) {
        this.client = opts.client;
        this.counterClient = opts.counterClient ?? opts.client;
        this.keyPrefix = opts.keyPrefix ?? 'os:';
        this.defaultTtlMs = opts.defaultTtlMs ?? DEFAULT_TTL_MS;
        this.nodeId = opts.nodeId ?? 'node';
    }

    async acquire(key: string, opts: LockAcquireOptions = {}): Promise<LockHandle | null> {
        if (this.closed) throw new Error('RedisLock is closed');
        const ttlMs = opts.ttlMs ?? this.defaultTtlMs;
        const waitMs = opts.waitMs ?? 0;
        const deadline = Date.now() + waitMs;

        // First attempt — fast path.
        const first = await this.tryAcquire(key, ttlMs);
        if (first || waitMs <= 0) return first;

        // Polling loop: simple, correct, good enough for typical
        // contention. Future: pub/sub-driven wakeup on release.
        while (Date.now() < deadline) {
            await sleep(Math.min(POLL_INTERVAL_MS, Math.max(1, deadline - Date.now())));
            const handle = await this.tryAcquire(key, ttlMs);
            if (handle) return handle;
        }
        return null;
    }

    async withLock<T>(
        key: string,
        fn: (h: LockHandle) => Promise<T>,
        opts?: LockAcquireOptions,
    ): Promise<T | null> {
        const handle = await this.acquire(key, opts);
        if (!handle) return null;
        try {
            return await fn(handle);
        } finally {
            await handle.release();
        }
    }

    async close(): Promise<void> {
        this.closed = true;
    }

    /**
     * One attempt: take the lock, then the token, then confirm the lock. The
     * order is what keeps tokens in step with holders (see the class comment).
     * The confirmation is a renewal that sets the caller's TTL in place of the
     * {@link CLAIM_MS} the lock is taken for, so the holder starts with all of it.
     */
    private async tryAcquire(key: string, ttlMs: number): Promise<LockHandle | null> {
        const lockKey = this.lockKey(key);
        const value = `${this.nodeId}:${randomUUID()}`;
        if (!(await this.trySet(lockKey, value, Math.max(ttlMs, CLAIM_MS)))) return null;
        try {
            const fencingToken = await this.nextFencingToken(key, ttlMs);
            // Lost: the lock ran out before the token arrived, and another
            // caller may hold it with a lower one.
            if (!(await this.extend(lockKey, value, ttlMs))) return null;
            return this.makeHandle(key, lockKey, value, fencingToken, ttlMs);
        } catch (err) {
            await this.drop(lockKey, value);
            throw err;
        }
    }

    private async nextFencingToken(key: string, ttlMs: number): Promise<bigint> {
        const token = await this.counterClient.eval(
            NEXT_FENCE_SCRIPT,
            1,
            this.fenceKey(key),
            String(ttlMs + FENCE_IDLE_MS),
        );
        return BigInt(token as string);
    }

    private async trySet(lockKey: string, value: string, ttlMs: number): Promise<boolean> {
        // SET key value NX PX ttlMs — atomic acquire.
        const res = await this.client.set(lockKey, value, 'PX', ttlMs, 'NX');
        return res === 'OK';
    }

    /** Restart the lock's TTL if `value` still holds it; false if it does not. */
    private async extend(lockKey: string, value: string, ttlMs: number): Promise<boolean> {
        return (await this.client.eval(RENEW_SCRIPT, 1, lockKey, value, String(ttlMs))) === 1;
    }

    /** Give the lock up if `value` still holds it. Best-effort: the TTL ends it otherwise. */
    private async drop(lockKey: string, value: string): Promise<void> {
        try {
            await this.client.eval(RELEASE_SCRIPT, 1, lockKey, value);
        } catch {
            /* swallow — release is best-effort */
        }
    }

    private makeHandle(
        logicalKey: string,
        lockKey: string,
        value: string,
        fencingToken: bigint,
        ttlMs: number,
    ): LockHandle {
        const self = this;
        let released = false;
        let currentTtl = ttlMs;
        // Local expiry timer — mirrors memory driver so `isHeld()` flips
        // on TTL without a Redis roundtrip. Not authoritative (clocks may
        // drift), but matches contract test expectations.
        let timer: NodeJS.Timeout | undefined = setTimeout(() => {
            released = true;
        }, ttlMs);

        return {
            key: logicalKey,
            fencingToken,
            isHeld(): boolean {
                return !released;
            },
            async renew(extendMs?: number): Promise<void> {
                if (released) {
                    throw new Error(`Lock "${logicalKey}" already released`);
                }
                const next = extendMs ?? currentTtl;
                if (!(await self.extend(lockKey, value, next))) {
                    released = true;
                    if (timer) { clearTimeout(timer); timer = undefined; }
                    throw new Error(
                        `Lock "${logicalKey}" no longer held (fence=${fencingToken})`,
                    );
                }
                currentTtl = next;
                if (timer) clearTimeout(timer);
                timer = setTimeout(() => { released = true; }, next);
            },
            async release(): Promise<void> {
                if (released) return;
                released = true;
                if (timer) { clearTimeout(timer); timer = undefined; }
                await self.drop(lockKey, value);
            },
        };
    }

    private lockKey(key: string): string {
        return `${this.keyPrefix}lock:${key}`;
    }

    private fenceKey(key: string): string {
        return `${this.keyPrefix}fence:${key}`;
    }
}

function sleep(ms: number): Promise<void> {
    return new Promise((r) => setTimeout(r, ms));
}
