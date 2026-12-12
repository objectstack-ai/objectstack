// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// The anonymous form doors carry a per-form, per-address limit (ADR-0121 D6;
// ADR-0138 D7): the counter behind them, on its own. Fixtures are synthetic.

import { describe, it, expect, vi } from 'vitest';
import {
    PUBLIC_FORM_CACHE_KEY_PREFIX,
    PUBLIC_FORM_RATE_LIMIT,
    PUBLIC_FORM_SERVER_SCOPE,
    PublicFormRateLimiter,
    publicFormRateLimitKey,
    publicFormRateLimitRefusal,
    type PublicFormCounterStore,
    type PublicFormRateLimitSubject,
} from './public-form-rate-limit';

const subject = (over: Partial<PublicFormRateLimitSubject> = {}): PublicFormRateLimitSubject => ({
    door: 'submit',
    scope: PUBLIC_FORM_SERVER_SCOPE,
    slug: 'contact',
    clientAddress: '203.0.113.7',
    ...over,
});

function clock(start = 1_000_000) {
    let t = start;
    return { now: () => t, advance: (ms: number) => { t += ms; } };
}

/** A cache double the way the memory adapter answers: the stored value back, TTL honoured. */
function memoryCache(now: () => number) {
    const entries = new Map<string, { value: unknown; expiresAt: number }>();
    const store: PublicFormCounterStore & { entries: typeof entries } = {
        entries,
        async get<T>(key: string) {
            const e = entries.get(key);
            if (!e || e.expiresAt <= now()) return undefined;
            return e.value as T;
        },
        async set<T>(key: string, value: T, ttl?: number) {
            entries.set(key, { value, expiresAt: now() + (ttl ?? 3600) * 1000 });
        },
    };
    return store;
}

/** Spend a subject's whole budget; every request in it is admitted. */
async function exhaust(limiter: PublicFormRateLimiter, s: PublicFormRateLimitSubject, store?: PublicFormCounterStore) {
    for (let i = 0; i < PUBLIC_FORM_RATE_LIMIT.max; i++) {
        expect(await limiter.take(s, store)).toEqual({ admitted: true });
    }
}

describe('the anonymous form doors carry a per-form, per-address limit', () => {
    it('admits exactly the budget per window, then refuses with the seconds left in the window', async () => {
        const c = clock();
        const limiter = new PublicFormRateLimiter({ now: c.now });
        await exhaust(limiter, subject());
        c.advance(15_000);
        expect(await limiter.take(subject())).toEqual({ admitted: false, retryAfterSeconds: PUBLIC_FORM_RATE_LIMIT.window - 15 });
    });

    it('a new window admits again once the old one ends', async () => {
        const c = clock();
        const limiter = new PublicFormRateLimiter({ now: c.now });
        await exhaust(limiter, subject());
        expect((await limiter.take(subject())).admitted).toBe(false);
        c.advance(PUBLIC_FORM_RATE_LIMIT.window * 1000);
        expect(await limiter.take(subject())).toEqual({ admitted: true });
    });

    it('one form exhausted does not limit another form for the same address', async () => {
        const limiter = new PublicFormRateLimiter({ now: clock().now });
        await exhaust(limiter, subject({ slug: 'form-a' }));
        expect((await limiter.take(subject({ slug: 'form-a' }))).admitted).toBe(false);
        expect(await limiter.take(subject({ slug: 'form-b' }))).toEqual({ admitted: true });
    });

    it('one address exhausted does not limit another address on the same form', async () => {
        const limiter = new PublicFormRateLimiter({ now: clock().now });
        await exhaust(limiter, subject({ clientAddress: '198.51.100.1' }));
        expect((await limiter.take(subject({ clientAddress: '198.51.100.1' }))).admitted).toBe(false);
        expect(await limiter.take(subject({ clientAddress: '198.51.100.2' }))).toEqual({ admitted: true });
    });

    it('each door and each scope counts on its own', async () => {
        const limiter = new PublicFormRateLimiter({ now: clock().now });
        await exhaust(limiter, subject({ door: 'submit', scope: 'environment:env_a' }));
        expect((await limiter.take(subject({ door: 'submit', scope: 'environment:env_a' }))).admitted).toBe(false);
        expect(await limiter.take(subject({ door: 'resolve', scope: 'environment:env_a' }))).toEqual({ admitted: true });
        expect(await limiter.take(subject({ door: 'submit', scope: 'environment:env_b' }))).toEqual({ admitted: true });
    });

    it('requests whose address is not established share one counter, and the server says so once', async () => {
        const warn = vi.fn();
        const limiter = new PublicFormRateLimiter({ now: clock().now, warn });
        await exhaust(limiter, subject({ clientAddress: undefined }));
        expect((await limiter.take(subject({ clientAddress: '' }))).admitted).toBe(false);
        expect(publicFormRateLimitKey(subject({ clientAddress: undefined })))
            .toBe(publicFormRateLimitKey(subject({ clientAddress: '' })));
        const unestablished = warn.mock.calls.filter(([, meta]) => meta?.notice === 'unestablished');
        expect(unestablished).toHaveLength(1);
    });

    it('key parts cannot run into one another', () => {
        expect(publicFormRateLimitKey(subject({ slug: 'a', clientAddress: 'b|c' })))
            .not.toBe(publicFormRateLimitKey(subject({ slug: 'a|b', clientAddress: 'c' })));
    });

    it('the per-process store stays bounded, dropping the oldest window and never the whole map', async () => {
        const limiter = new PublicFormRateLimiter({ now: clock().now, maxKeys: 3 });
        await exhaust(limiter, subject({ clientAddress: 'keep' }));
        await limiter.take(subject({ clientAddress: 'x1' }));
        await limiter.take(subject({ clientAddress: 'x2' }));
        expect(limiter.size).toBe(3);
        await limiter.take(subject({ clientAddress: 'x3' }));
        expect(limiter.size).toBe(3);
        // The oldest window ('keep') went; the two newer ones are still counting.
        expect(await limiter.take(subject({ clientAddress: 'keep' }))).toEqual({ admitted: true });
    });

    it('the refusal is a 429 carrying Retry-After and details.retryAfterSeconds in the same whole seconds', () => {
        const refusal = publicFormRateLimitRefusal(12.2);
        expect(refusal.status).toBe(429);
        expect(refusal.code).toBe('RATE_LIMIT_EXCEEDED');
        expect(refusal.headers['Retry-After']).toBe('13');
        expect(refusal.details).toEqual({ retryAfterSeconds: 13 });
    });
});

describe('the limit counts in the shared cache when one is handed over (ADR-0069 D2)', () => {
    it('counts in the store, not in the process: two limiters sharing one store share one budget', async () => {
        const c = clock();
        const cache = memoryCache(c.now);
        const nodeA = new PublicFormRateLimiter({ now: c.now });
        const nodeB = new PublicFormRateLimiter({ now: c.now });
        for (let i = 0; i < PUBLIC_FORM_RATE_LIMIT.max; i++) {
            expect(await (i % 2 === 0 ? nodeA : nodeB).take(subject(), cache)).toEqual({ admitted: true });
        }
        expect((await nodeB.take(subject(), cache)).admitted).toBe(false);
        expect(nodeA.size).toBe(0);
        expect([...cache.entries.keys()].every((k) => k.startsWith(PUBLIC_FORM_CACHE_KEY_PREFIX))).toBe(true);
    });

    it('writes each window with a TTL no longer than what is left of it', async () => {
        const c = clock();
        const cache = memoryCache(c.now);
        const set = vi.spyOn(cache, 'set');
        const limiter = new PublicFormRateLimiter({ now: c.now });
        await limiter.take(subject(), cache);
        c.advance(20_000);
        await limiter.take(subject(), cache);
        expect(set.mock.calls.map((call) => call[2])).toEqual([PUBLIC_FORM_RATE_LIMIT.window, PUBLIC_FORM_RATE_LIMIT.window - 20]);
    });

    it('requests arriving together for one key are counted one at a time', async () => {
        const c = clock();
        const cache = memoryCache(c.now);
        const limiter = new PublicFormRateLimiter({ now: c.now });
        const verdicts = await Promise.all(
            Array.from({ length: PUBLIC_FORM_RATE_LIMIT.max + 5 }, () => limiter.take(subject(), cache)),
        );
        expect(verdicts.filter((v) => v.admitted)).toHaveLength(PUBLIC_FORM_RATE_LIMIT.max);
    });

    it('a stored value it cannot read restarts the window', async () => {
        const c = clock();
        const cache = memoryCache(c.now);
        const limiter = new PublicFormRateLimiter({ now: c.now });
        await cache.set(PUBLIC_FORM_CACHE_KEY_PREFIX + publicFormRateLimitKey(subject()), 'not json');
        expect(await limiter.take(subject(), cache)).toEqual({ admitted: true });
    });

    it('without a store it counts in the process and says so once', async () => {
        const warn = vi.fn();
        const limiter = new PublicFormRateLimiter({ now: clock().now, warn });
        await limiter.take(subject());
        await limiter.take(subject({ slug: 'other' }));
        const perProcess = warn.mock.calls.filter(([, meta]) => meta?.notice === 'per-process');
        expect(perProcess).toHaveLength(1);
        expect(limiter.size).toBe(2);
    });

    it('a store that fails is said once, and the request still counts, in the process', async () => {
        const warn = vi.fn();
        const failing: PublicFormCounterStore = {
            get: async () => { throw new Error('cache down'); },
            set: async () => undefined,
        };
        const limiter = new PublicFormRateLimiter({ now: clock().now, warn });
        await exhaust(limiter, subject(), failing);
        expect((await limiter.take(subject(), failing)).admitted).toBe(false);
        const failed = warn.mock.calls.filter(([, meta]) => meta?.notice === 'store-failed');
        expect(failed).toHaveLength(1);
        expect(failed[0][1]?.error).toBeInstanceOf(Error);
    });
});
