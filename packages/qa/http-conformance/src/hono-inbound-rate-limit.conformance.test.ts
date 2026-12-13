// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A declared inbound rate limit is applied on a server built with
 * `createHonoApp`, as it is on the `http.server` door.
 *
 * ## The rule
 *
 * `server.security.rateLimit` is a SERVER-level budget (`docs/HARDENING.md`
 * § Rate limiting): composing the kernel yourself, it is declared to the
 * dispatcher plugin (`createDispatcherPlugin({ rateLimit })`), and a caller
 * over budget is answered `429` with `Retry-After`. The rule is about the
 * deployment, not about one door: a request that reaches the kernel through
 * `@objectstack/hono`'s `createHonoApp` is the same deployment's request.
 *
 * ## Status
 *
 * The over-budget rows are `it.fails`: green until the rule holds on this
 * door, red the moment it does, which is the cue to promote them to `it`.
 * How `createHonoApp` takes the budget is an open product decision; this file
 * pins the rule, not a mechanism.
 *
 * `it.fails` is green on ANY failure, so the harness is asserted on its own,
 * in plain `it` rows: the composition boots, every request under budget is
 * answered by the dispatcher (not `429`, not a boot error), and on the
 * `http.server` shape the limiter really was armed — so a red here is the
 * rule, never a broken fixture.
 *
 * ## Why this lives HERE
 *
 * `packages/adapters/hono` aliases `@objectstack/runtime` to a stub for its
 * whole suite; the limiter and the dispatcher plugin are runtime code. Here
 * `@objectstack/hono` is this checkout's adapter SOURCE and
 * `@objectstack/runtime` the real package, as in the sibling
 * `hono-*.conformance.test.ts` files.
 */

import { describe, it, expect, afterEach, vi } from 'vitest';
import { LiteKernel } from '@objectstack/core';
import { createDispatcherPlugin } from '@objectstack/runtime';
import { createHonoApp } from '@objectstack/hono';

const PREFIX = '/api/v1';
const MAX_REQUESTS = 2;
const BUDGET = { enabled: true, windowMs: 60_000, maxRequests: MAX_REQUESTS };
/** One caller, as `@hono/node-server` reports the socket peer. */
const PEER = { incoming: { socket: { remoteAddress: '203.0.113.7' } } };

/**
 * A stand-in `http.server`: every route registration is accepted and
 * ignored, and `use()` calls are recorded so the harness can prove the
 * limiter was armed on that door.
 */
function recordingHttpServer() {
    const used: unknown[] = [];
    const server = new Proxy({} as Record<string, unknown>, {
        get(_target, prop) {
            if (prop === 'use') return (mw: unknown) => { used.push(mw); };
            if (prop === 'then') return undefined;
            return () => undefined;
        },
    });
    return { server, used };
}

async function boot(opts: { httpServer: boolean }) {
    const warnings: string[] = [];
    const kernel = new LiteKernel();
    const recorder = recordingHttpServer();
    if (opts.httpServer) {
        kernel.use({
            name: 'test.http-server-stand-in',
            version: '1.0.0',
            init: (c: any) => { c.registerService('http.server', recorder.server); },
        } as any);
    }
    kernel.use(createDispatcherPlugin({ prefix: PREFIX, rateLimit: { budget: BUDGET, trustProxy: false } }));
    const kernelLogger = (kernel as any).logger;
    if (kernelLogger?.warn) {
        vi.spyOn(kernelLogger, 'warn').mockImplementation((m: unknown) => { warnings.push(String(m)); });
    }
    await kernel.bootstrap();

    const app = createHonoApp({ kernel: kernel as any, prefix: PREFIX, cors: false });
    const send = async () => {
        const res = await app.request(`http://localhost${PREFIX}/discovery`, { method: 'GET' }, PEER);
        return { status: res.status, retryAfter: res.headers.get('retry-after') };
    };
    return { send, used: recorder.used, warnings };
}

afterEach(() => { vi.restoreAllMocks(); });

describe.each([
    ['a kernel with no http.server (the hosted-door shape)', false],
    ['a kernel that also serves an http.server', true],
])('createHonoApp over %s, with a declared inbound budget', (_label, httpServer) => {
    it(`harness: the first ${MAX_REQUESTS} requests are answered by the dispatcher`, async () => {
        const { send, used } = await boot({ httpServer });
        for (let i = 0; i < MAX_REQUESTS; i += 1) {
            const answer = await send();
            expect(answer.status).not.toBe(429);
            expect(answer.status).toBeLessThan(500);
        }
        // On the http.server shape the budget WAS armed — on that door.
        if (httpServer) expect(used.length).toBeGreaterThan(0);
    });

    it.fails(`the request over budget is answered 429 with Retry-After`, async () => {
        const { send } = await boot({ httpServer });
        for (let i = 0; i < MAX_REQUESTS; i += 1) await send();
        const over = await send();
        expect(over.status).toBe(429);
        expect(Number(over.retryAfter)).toBeGreaterThan(0);
    });
});
