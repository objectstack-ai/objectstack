// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A starting environment at the dispatcher's throw exit, driven through the
 * mounted `POST /analytics/query`, and the sandbox boundary that keeps an app
 * body from claiming the same thing.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { declaredNotReady } from '@objectstack/types';

// Paid at collection, not inside a case's clocked window: the dispatcher reaches it by dynamic import.
import '@objectstack/metadata';

import { createDispatcherPlugin } from './dispatcher-plugin.js';
import { QuickJSScriptRunner } from './sandbox/quickjs-runner.js';

const RETRY = { retryable: true, retryStrategy: 'retry_after', retryAfterSeconds: 15 };
const AUTH = { api: { getSession: async () => ({ user: { id: 'usr_caller' } }) } };

async function answerTo(thrown: unknown) {
    const handlers: Record<string, (req: any, res: any) => any> = {};
    const rec = (verb: string) => (path: string, handler: any) => { handlers[`${verb} ${path}`] = handler; };
    const server = { get: rec('GET'), post: rec('POST'), put: rec('PUT'), delete: rec('DELETE'), patch: rec('PATCH') };
    const services: Record<string, unknown> = { analytics: { query: async () => { throw thrown; } }, auth: AUTH };
    const kernel = { getService: (name: string) => services[name], getServiceAsync: async (name: string) => services[name] };
    await createDispatcherPlugin({ prefix: '/api/v1', securityHeaders: false }).start?.({
        getKernel: () => kernel,
        getService: (name: string) => (name === 'http.server' ? server : undefined),
        logger: { info() {}, warn() {}, error() {}, debug() {} },
        hook: () => {},
        on: () => {},
    } as any);
    const out = { status: 0, body: undefined as any, headers: {} as Record<string, unknown> };
    const res: any = {
        status(code: number) { out.status = code; return res; },
        header(name: string, value: unknown) { out.headers[name] = value; return res; },
        json(body: unknown) { out.body = body; return res; },
    };
    await handlers['POST /api/v1/analytics/query']({ body: { cube: 'c', measures: ['m'] }, query: {} }, res);
    return out;
}

let quiet: ReturnType<typeof vi.spyOn>;
beforeEach(() => { quiet = vi.spyOn(console, 'error').mockImplementation(() => {}); });
afterEach(() => { quiet.mockRestore(); });

describe('a starting environment at the dispatcher door', () => {
    it('answers 503 with the retry fields and Retry-After, prose withheld', async () => {
        const out = await answerTo(Object.assign(new Error('starting'), { statusCode: 503, retryAfterSeconds: 15 }));
        expect(out.status).toBe(503);
        expect(out.body).toEqual({
            success: false,
            error: { code: 'SERVICE_UNAVAILABLE', message: 'Internal server error', httpStatus: 503, ...RETRY },
        });
        expect(out.headers['Retry-After']).toBe('15');
    });

    it('a store fault answers 503 with none of them', async () => {
        const out = await answerTo(Object.assign(new Error('down'), { status: 503, code: 'SERVICE_UNAVAILABLE' }));
        expect(out.status).toBe(503);
        for (const key of Object.keys(RETRY)) expect(out.body.error).not.toHaveProperty(key);
        expect(out.headers).not.toHaveProperty('Retry-After');
    });
});

describe('a sandboxed body cannot claim it', () => {
    it('drops retryAfterSeconds at the sandbox boundary, so its 503 promises nothing', async () => {
        const runner = new QuickJSScriptRunner({ hookTimeoutMs: 10_000 });
        const thrown: any = await runner.runScript(
            {
                language: 'js',
                source: "throw Object.assign(new Error('x'), { status: 503, statusCode: 503, code: 'BUSY', retryAfterSeconds: 15 });",
                capabilities: [],
            },
            { input: {} } as any,
            { origin: { kind: 'hook', name: 'h' } } as any,
        ).then(() => undefined, (e: unknown) => e);
        // The status crosses, which is what makes the absent wait a measurement.
        expect(thrown?.status).toBe(503);
        expect(thrown?.retryAfterSeconds).toBeUndefined();
        expect(declaredNotReady(thrown)).toBeUndefined();
    });
});
