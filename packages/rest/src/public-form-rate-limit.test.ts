// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// The anonymous form doors carry a per-form, per-address limit (ADR-0121 D6;
// ADR-0138 D7): the counter behind them, on its own. Fixtures are synthetic.

import { describe, it, expect } from 'vitest';
import {
    PUBLIC_FORM_RATE_LIMIT,
    PublicFormRateLimiter,
    publicFormRateLimitKey,
    publicFormRateLimitRefusal,
    type PublicFormRateLimitSubject,
} from './public-form-rate-limit';

const subject = (over: Partial<PublicFormRateLimitSubject> = {}): PublicFormRateLimitSubject => ({
    door: 'submit',
    environmentId: undefined,
    slug: 'contact',
    clientAddress: '203.0.113.7',
    ...over,
});

function clock(start = 1_000_000) {
    let t = start;
    return { now: () => t, advance: (ms: number) => { t += ms; } };
}

/** Spend a subject's whole budget; every request in it is admitted. */
function exhaust(limiter: PublicFormRateLimiter, s: PublicFormRateLimitSubject): void {
    for (let i = 0; i < PUBLIC_FORM_RATE_LIMIT.max; i++) {
        expect(limiter.take(s)).toEqual({ admitted: true });
    }
}

describe('the anonymous form doors carry a per-form, per-address limit', () => {
    it('admits exactly the budget per window, then refuses with the seconds left in the window', () => {
        const c = clock();
        const limiter = new PublicFormRateLimiter({ now: c.now });
        exhaust(limiter, subject());
        c.advance(15_000);
        expect(limiter.take(subject())).toEqual({ admitted: false, retryAfterSeconds: PUBLIC_FORM_RATE_LIMIT.window - 15 });
    });

    it('a new window admits again once the old one ends', () => {
        const c = clock();
        const limiter = new PublicFormRateLimiter({ now: c.now });
        exhaust(limiter, subject());
        expect(limiter.take(subject()).admitted).toBe(false);
        c.advance(PUBLIC_FORM_RATE_LIMIT.window * 1000);
        expect(limiter.take(subject())).toEqual({ admitted: true });
    });

    it('one form exhausted does not limit another form for the same address', () => {
        const limiter = new PublicFormRateLimiter({ now: clock().now });
        exhaust(limiter, subject({ slug: 'form-a' }));
        expect(limiter.take(subject({ slug: 'form-a' })).admitted).toBe(false);
        expect(limiter.take(subject({ slug: 'form-b' }))).toEqual({ admitted: true });
    });

    it('one address exhausted does not limit another address on the same form', () => {
        const limiter = new PublicFormRateLimiter({ now: clock().now });
        exhaust(limiter, subject({ clientAddress: '198.51.100.1' }));
        expect(limiter.take(subject({ clientAddress: '198.51.100.1' })).admitted).toBe(false);
        expect(limiter.take(subject({ clientAddress: '198.51.100.2' }))).toEqual({ admitted: true });
    });

    it('each door and each environment counts on its own', () => {
        const limiter = new PublicFormRateLimiter({ now: clock().now });
        exhaust(limiter, subject({ door: 'submit', environmentId: 'env_a' }));
        expect(limiter.take(subject({ door: 'submit', environmentId: 'env_a' })).admitted).toBe(false);
        expect(limiter.take(subject({ door: 'resolve', environmentId: 'env_a' }))).toEqual({ admitted: true });
        expect(limiter.take(subject({ door: 'submit', environmentId: 'env_b' }))).toEqual({ admitted: true });
    });

    it('requests whose address is not established share one counter', () => {
        const limiter = new PublicFormRateLimiter({ now: clock().now });
        exhaust(limiter, subject({ clientAddress: undefined }));
        expect(limiter.take(subject({ clientAddress: '' })).admitted).toBe(false);
        expect(publicFormRateLimitKey(subject({ clientAddress: undefined })))
            .toBe(publicFormRateLimitKey(subject({ clientAddress: '' })));
    });

    it('key parts cannot run into one another', () => {
        expect(publicFormRateLimitKey(subject({ slug: 'a', clientAddress: 'b|c' })))
            .not.toBe(publicFormRateLimitKey(subject({ slug: 'a|b', clientAddress: 'c' })));
    });

    it('the store stays bounded, dropping the oldest window and never the whole map', () => {
        const limiter = new PublicFormRateLimiter({ now: clock().now, maxKeys: 3 });
        exhaust(limiter, subject({ clientAddress: 'keep' }));
        limiter.take(subject({ clientAddress: 'x1' }));
        limiter.take(subject({ clientAddress: 'x2' }));
        expect(limiter.size).toBe(3);
        limiter.take(subject({ clientAddress: 'x3' }));
        expect(limiter.size).toBe(3);
        // The oldest window ('keep') went; the two newer ones are still counting.
        expect(limiter.take(subject({ clientAddress: 'keep' }))).toEqual({ admitted: true });
    });

    it('the refusal is a 429 carrying Retry-After in whole seconds', () => {
        const refusal = publicFormRateLimitRefusal(12.2);
        expect(refusal.status).toBe(429);
        expect(refusal.body.code).toBe('RATE_LIMIT_EXCEEDED');
        expect(refusal.headers['Retry-After']).toBe('13');
    });
});
