// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A starting environment thrown out of a Hono-mounted handler, at both doors
 * this adapter renders a declared envelope at: a wrapped route and a raw mount.
 */

import { describe, it, expect } from 'vitest';
import { HonoHttpServer } from './adapter';

const RETRY = { retryable: true, retryStrategy: 'retry_after', retryAfterSeconds: 15 };
const noop = () => {};

async function answerTo(door: 'wrapped' | 'raw', props: Record<string, unknown>) {
    const s = new HonoHttpServer(0);
    s.setLogger({ debug: noop, info: noop, warn: noop, error: noop, fatal: noop } as any);
    const thrown = () => Object.assign(new Error('Environment is still starting.'), props);
    if (door === 'raw') s.getRawApp().get('/x', () => { throw thrown(); });
    else s.get('/x', async () => { throw thrown(); });
    const res = await s.getRawApp().fetch(new Request('http://localhost/x'));
    return { status: res.status, header: res.headers.get('retry-after'), body: await res.json() as any };
}

describe.each(['wrapped', 'raw'] as const)('a starting environment at the %s Hono door', (door) => {
    it('needs no code: 503, the derived code, the fields and Retry-After, prose withheld', async () => {
        expect(await answerTo(door, { statusCode: 503, retryAfterSeconds: 15 })).toEqual({
            status: 503,
            header: '15',
            body: { success: false, error: { code: 'SERVICE_UNAVAILABLE', message: 'Internal server error', ...RETRY } },
        });
    });

    it('carries a host\'s own code beside the derived one, and its sentence when declared a refusal', async () => {
        // adr0112-ok: an unregistered PRODUCER spelling, the fixture for its demotion to `declaredCode`
        const { status, body } = await answerTo(door, { statusCode: 503, retryAfterSeconds: 15, code: 'kernel_warming', refusal: true });
        expect(status).toBe(503);
        expect(body.error).toEqual({
            code: 'SERVICE_UNAVAILABLE', declaredCode: 'kernel_warming', message: 'Environment is still starting.', ...RETRY,
        });
    });

    it('a store fault is a 503 with no fields and no header', async () => {
        const { status, header, body } = await answerTo(door, { status: 503, code: 'SERVICE_UNAVAILABLE' });
        expect(status).toBe(503);
        expect(header).toBeNull();
        expect(Object.keys(body.error).sort()).toEqual(['code', 'message']);
    });

    it('an unregistered code with no wait still answers the generic 500', async () => {
        // adr0112-ok: an unregistered PRODUCER spelling, the fixture for its demotion to `declaredCode`
        const { status, header } = await answerTo(door, { statusCode: 503, code: 'kernel_warming' });
        expect(status).toBe(500);
        expect(header).toBeNull();
    });
});
