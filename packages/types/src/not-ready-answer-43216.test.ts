// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect } from 'vitest';
import { applyRetryAfter, declaredNotReady, mapDataError, notReadyFieldsOf, sendError } from './index.js';

const RETRY = { retryable: true, retryStrategy: 'retry_after', retryAfterSeconds: 15 };
const thrown = (props: Record<string, unknown>) => Object.assign(new Error('starting'), props);

/** A response that records what was written. */
function recorder() {
    const headers: Record<string, unknown> = {};
    const out = { status: 0, body: undefined as any, headers };
    const res = {
        status(code: number) { out.status = code; return res; },
        json(body: unknown) { out.body = body; return body; },
        header(name: string, value: string | string[]) { headers[name] = value; return res; },
    };
    return { res, out };
}

describe('declaredNotReady', () => {
    it.each([
        ['statusCode', { statusCode: 503, retryAfterSeconds: 15 }],
        ['status', { status: 503, retryAfterSeconds: 15 }],
        ['a string status beside statusCode', { status: 'UNAVAILABLE', statusCode: 503, retryAfterSeconds: 15 }],
    ])('reads the declaration through %s', (_label, props) => {
        expect(declaredNotReady(thrown(props))).toEqual(RETRY);
    });

    it('rounds a fraction up to the whole second the header takes', () => {
        expect(declaredNotReady(thrown({ status: 503, retryAfterSeconds: 0.2 }))?.retryAfterSeconds).toBe(1);
    });

    it.each([
        ['a 503 with no wait (a store fault)', { status: 503, code: 'SERVICE_UNAVAILABLE' }],
        ['a 429 with a wait', { status: 429, retryAfterSeconds: 15 }],
        ['a wait with no status', { retryAfterSeconds: 15 }],
        ['a numeric status that is not 503 beside statusCode 503', { status: 500, statusCode: 503, retryAfterSeconds: 15 }],
        ['zero', { status: 503, retryAfterSeconds: 0 }],
        ['a negative wait', { status: 503, retryAfterSeconds: -1 }],
        ['NaN', { status: 503, retryAfterSeconds: Number.NaN }],
        ['Infinity', { status: 503, retryAfterSeconds: Number.POSITIVE_INFINITY }],
        ['a string wait', { status: 503, retryAfterSeconds: '15' }],
    ])('says nothing for %s', (_label, props) => {
        expect(declaredNotReady(thrown(props))).toBeUndefined();
    });

    it.each([undefined, null, 'x', 503])('says nothing for the thrown value %s', (value) => {
        expect(declaredNotReady(value)).toBeUndefined();
    });
});

describe('the body and the header', () => {
    it('reads the fields back from either envelope, and only when retryable is true', () => {
        expect(notReadyFieldsOf({ error: 'x', ...RETRY })).toEqual(RETRY);
        expect(notReadyFieldsOf({ success: false, error: { code: 'X', ...RETRY } })).toEqual(RETRY);
        expect(notReadyFieldsOf({ error: 'x', retryAfterSeconds: 15 })).toBeUndefined();
        expect(notReadyFieldsOf({ error: { details: { retryAfterSeconds: 15 } } })).toBeUndefined();
        expect(notReadyFieldsOf(null)).toBeUndefined();
    });

    it('writes no header for a body without them, and tolerates a sink with no header()', () => {
        const { res, out } = recorder();
        applyRetryAfter(res, { error: 'x', code: 'SERVICE_UNAVAILABLE' });
        expect(out.headers).toEqual({});
        expect(() => applyRetryAfter({}, RETRY)).not.toThrow();
    });

    it('the flat classification carries the fields, code or no code', () => {
        const bare = mapDataError(thrown({ statusCode: 503, retryAfterSeconds: 15 }));
        expect(bare).toMatchObject({ status: 503, body: RETRY });
        expect(bare.body).not.toHaveProperty('code');
        // adr0112-ok: an unregistered PRODUCER spelling, the fixture for its demotion to `declaredCode`
        const coded = mapDataError(thrown({ statusCode: 503, retryAfterSeconds: 15, code: 'kernel_warming' }));
        expect(coded.body).toMatchObject({ code: 'SERVICE_UNAVAILABLE', declaredCode: 'kernel_warming', ...RETRY });
    });

    it('the flat classification of a store fault carries none of them', () => {
        const { status, body } = mapDataError(thrown({ status: 503, code: 'SERVICE_UNAVAILABLE' }));
        expect(status).toBe(503);
        for (const key of Object.keys(RETRY)) expect(body).not.toHaveProperty(key);
    });

    it('the nested writer sends the fields and the header together', () => {
        const { res, out } = recorder();
        sendError(res, 503, 'SERVICE_UNAVAILABLE', 'm', RETRY as any);
        expect(out).toEqual({
            status: 503,
            body: { success: false, error: { code: 'SERVICE_UNAVAILABLE', message: 'm', ...RETRY } },
            headers: { 'Retry-After': '15' },
        });
    });
});
