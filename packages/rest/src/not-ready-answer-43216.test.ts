// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A starting environment answers alike at every REST door.
 *
 * The throw is the host's: a `503` with `retryAfterSeconds`. Two questions, each
 * over the routes `RestServer` really registers:
 *
 *  - the caller's identity cannot be resolved because the environment is still
 *    starting, so `resolveExecCtx` rejects. EVERY registered route that asks it
 *    is driven, not a hand-kept list, so a route added with its own catch-all
 *    `500` fails here;
 *  - the environment's protocol cannot be acquired (`resolveProtocol`), on the
 *    `/data` routes.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { AuthzStoreUnavailableError } from '@objectstack/core';
// Paid at collection, not inside a case's clocked window: the source reaches it by dynamic import.
import '@objectstack/objectql';
import { RestServer } from './rest-server.js';
import { registerExternalDatasourceRoutes } from './external-datasource-routes.js';
import { registerPackageRoutes } from './package-routes.js';

const RETRY = { retryable: true, retryStrategy: 'retry_after', retryAfterSeconds: 15 };
const starting = (extra: Record<string, unknown> = {}) =>
    Object.assign(new Error('Environment is still starting.'), { statusCode: 503, retryAfterSeconds: 15, ...extra });

function mockRes() {
    const out = { status: 200, body: undefined as any, headers: {} as Record<string, unknown> };
    const res: any = {
        status(code: number) { out.status = code; return res; },
        json(body: unknown) { out.body = body; return res; },
        send(body: unknown) { out.body = body; return res; },
        header(name: string, value: unknown) { out.headers[name] = value; return res; },
        setHeader(name: string, value: unknown) { out.headers[name] = value; return res; },
        write: vi.fn(), end: vi.fn(),
    };
    return { res, out };
}

function boot(seam: 'resolveExecCtx' | 'resolveProtocol', thrown: () => unknown) {
    const verb = () => vi.fn();
    const server = { get: verb(), post: verb(), put: verb(), delete: verb(), patch: verb(), use: verb(), listen: verb(), close: verb() };
    const service = async () => ({});
    const rest = new RestServer(
        server as any, {} as any, { api: { requireAuth: false } } as any,
        undefined, undefined, undefined, undefined,
        service as any, service as any, service as any, service as any, service as any,
    );
    const asked = vi.fn(async () => { throw thrown(); });
    (rest as any).resolveExecCtx = seam === 'resolveExecCtx' ? asked : async () => ({ userId: 'u1' });
    if (seam === 'resolveProtocol') (rest as any).resolveProtocol = asked;
    rest.registerRoutes();
    return { rest: rest as any, asked };
}

async function drive(route: any) {
    const { res, out } = mockRes();
    const params = { object: 'task', id: 'r1', slug: 's', type: 'object', name: 'task', userId: 'u1', jobId: 'j1' };
    await route.handler({ method: route.method, path: route.path, url: route.path, params, query: {}, headers: {}, body: {} }, res);
    return out;
}

/** The retry fields of a body, from the slot its own envelope declares. */
const fieldsOf = (body: any) => {
    const at = body?.error !== null && typeof body?.error === 'object' ? body.error : body;
    return { retryable: at?.retryable, retryStrategy: at?.retryStrategy, retryAfterSeconds: at?.retryAfterSeconds };
};

let quiet: ReturnType<typeof vi.spyOn>[];
beforeEach(() => { quiet = (['error', 'warn'] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => {})); });
afterEach(() => { for (const spy of quiet) spy.mockRestore(); });

describe('a starting environment at the REST doors', () => {
    it('every registered route that resolves its caller answers 503, the fields and Retry-After', async () => {
        const { rest, asked } = boot('resolveExecCtx', starting);
        const wrong: string[] = [];
        let reached = 0;
        for (const route of rest.getRoutes()) {
            asked.mockClear();
            const label = `${route.method} ${route.path}`;
            let out;
            try { out = await drive(route); } catch (e) { out = { status: `escaped: ${(e as Error).message}`, body: undefined, headers: {} }; }
            if (asked.mock.calls.length === 0) continue;
            reached += 1;
            const got = { status: out.status, ...fieldsOf(out.body), header: (out.headers as any)['Retry-After'] };
            if (JSON.stringify(got) !== JSON.stringify({ status: 503, ...RETRY, header: '15' })) wrong.push(`${label} -> ${JSON.stringify(got)}`);
        }
        expect(wrong).toEqual([]);
        // The sweep must not go green by reaching nothing.
        expect(reached).toBeGreaterThanOrEqual(85);
    });

    it.each(['GET', 'POST'])('%s /data/:object answers it when the protocol cannot be acquired', async (method) => {
        const { rest } = boot('resolveProtocol', starting);
        const out = await drive(rest.getRoutes().find((r: any) => r.method === method && r.path === '/api/v1/data/:object'));
        expect(out.status).toBe(503);
        expect(out.body).toEqual({ error: 'Internal server error', ...RETRY });
        expect(out.headers['Retry-After']).toBe('15');
    });

    it('/data shows the host\'s own sentence when it is declared a refusal', async () => {
        const { rest } = boot('resolveProtocol', () => starting({ code: 'SERVICE_UNAVAILABLE', refusal: true }));
        const out = await drive(rest.getRoutes().find((r: any) => r.method === 'GET' && r.path === '/api/v1/data/:object'));
        expect(out.body).toEqual({ error: 'Environment is still starting.', code: 'SERVICE_UNAVAILABLE', ...RETRY });
    });

    it('a store that cannot be read is a 503 that promises nothing', async () => {
        for (const path of ['/api/v1/data/:object', '/api/v1/security/explain']) {
            const { rest } = boot('resolveExecCtx', () => new AuthzStoreUnavailableError('sys_user', new Error('down')));
            const out = await drive(rest.getRoutes().find((r: any) => r.method === 'GET' && r.path === path));
            expect(out.status).toBe(503);
            expect(fieldsOf(out.body)).toEqual({ retryable: undefined, retryStrategy: undefined, retryAfterSeconds: undefined });
            expect(out.headers).not.toHaveProperty('Retry-After');
        }
    });

    it('the external-datasource family answers it instead of its own 400', async () => {
        const routes: Record<string, any> = {};
        const rec = (verb: string) => (path: string, handler: any) => { routes[`${verb} ${path}`] = handler; };
        registerExternalDatasourceRoutes(
            { get: rec('GET'), post: rec('POST'), put: rec('PUT'), delete: rec('DELETE'), patch: rec('PATCH') } as any,
            { getService: () => ({ listRemoteTables: async () => { throw starting(); } }) } as any,
            '/api/v1',
            { resolveExecutionContext: async () => ({ userId: 'u', systemPermissions: ['manage_platform_settings', 'manage_metadata'] }) } as any,
        );
        const key = Object.keys(routes).find((k) => k.startsWith('GET') && /tables/.test(k))!;
        const { res, out } = mockRes();
        await routes[key]({ params: { name: 'wh' }, query: {}, headers: {}, body: {} }, res);
        expect({ status: out.status, ...fieldsOf(out.body), header: out.headers['Retry-After'] }).toEqual({ status: 503, ...RETRY, header: '15' });
    });

    it.each([
        ['the caller cannot be resolved yet', async () => { throw starting(); }, vi.fn(), 0],
        ['the package service is not ready yet', async () => ({ userId: 'u', systemPermissions: ['manage_metadata'] }), vi.fn(async () => { throw starting(); }), 1],
    ])('POST /packages/publish answers it when %s', async (_when, resolveExecutionContext, publish, published) => {
        const routes: Record<string, any> = {};
        const rec = (verb: string) => (path: string, handler: any) => { routes[`${verb} ${path}`] = handler; };
        registerPackageRoutes(
            { get: rec('GET'), post: rec('POST'), put: rec('PUT'), delete: rec('DELETE'), patch: rec('PATCH') } as any,
            () => ({ publish }) as any,
            '/api/v1',
            { resolveExecutionContext, resolveTenancyPosture: async () => undefined } as any,
        );
        const { res, out } = mockRes();
        await routes['POST /api/v1/packages/publish']({ params: {}, query: {}, headers: {}, body: { manifest: { id: 'a', version: '1.0.0' }, metadata: [] } }, res);
        expect({ status: out.status, ...fieldsOf(out.body), header: out.headers['Retry-After'] }).toEqual({ status: 503, ...RETRY, header: '15' });
        expect(publish).toHaveBeenCalledTimes(published);
    });
});
