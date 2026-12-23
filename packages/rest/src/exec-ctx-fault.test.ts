// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#43215] What a door answers when the caller could not be judged because the
 * environment is still starting.
 *
 * On a host whose environment kernel is still building,
 * `kernelManager.getOrCreate` rejects with an error that declares its own 503.
 * `computeExecCtx` turned that into "no context", so `/meta` answered 401 to a
 * person with a valid session.
 *
 * Driven through a REAL Hono server on purpose: what a handler throws is
 * answered by the host's error handler, which keeps a declared status only for
 * a registered code. `kernel_warming`, or no code at all, reads there as 500,
 * and a stub server cannot show that.
 */

// Paid at collection, not inside a case's clock: the routes' reach loads it lazily.
import '@objectstack/objectql';

import { describe, it, expect } from 'vitest';
import { AuthzStoreUnavailableError } from '@objectstack/core';
import { HonoHttpServer } from '@objectstack/plugin-hono-server';
import { rethrowUnjudgedCallerFault } from './exec-ctx-fault.js';
import { registerPackageRoutes } from './package-routes.js';
import { RestServer } from './rest-server.js';

/** What a host's kernel manager rejects with while the environment starts. */
const starting = () => Object.assign(new Error('environment kernel is starting'), {
    statusCode: 503, retryAfterSeconds: 15,
    code: 'kernel_warming', // adr0112-ok: a host's own spelling, thrown at this server; the case is that no ledger knows it
});
/** The same declaration with no code of its own. */
const startingWithoutCode = () => Object.assign(new Error('environment kernel is starting'), {
    statusCode: 503, retryAfterSeconds: 15,
});

/** Every method answers; none decides. */
const anyService = () => new Proxy({}, {
    get: (_t, k) => (k === 'then' ? undefined : async () => ({})),
});

interface Seams { kernelManager?: unknown; authServiceProvider?: unknown; objectQLProvider?: unknown }

/** A real `RestServer` on a real Hono server, wired only at its constructor seams. */
function boot(seams: Seams) {
    const server = new HonoHttpServer(0);
    const service = async () => anyService();
    const rest = new RestServer(
        server as any, anyService() as any, {} as any,
        seams.kernelManager as any, undefined, () => 'env_1',
        seams.authServiceProvider as any, seams.objectQLProvider as any,
        // The slot between `sharing` and `approvals` is retired: typed `undefined`.
        service, service, undefined, service, service, service, service, service,
        () => true, service,
    );
    rest.registerRoutes();
    registerPackageRoutes(server as any, () => anyService() as any, '/api/v1', {
        resolveExecutionContext: (req: any) => rest.resolvePackageRouteExecutionContext(req),
    } as any);
    const app = server.getRawApp() as { fetch(req: Request): Response | Promise<Response> };
    const ask = async (method: string, path: string) => {
        const res = await app.fetch(new Request(`http://local${path}`, {
            method,
            headers: { 'content-type': 'application/json', cookie: 'session=valid' },
            ...(method === 'GET' || method === 'DELETE' ? {} : { body: '{}' }),
        }));
        const text = await res.text();
        let body: any = text;
        try { body = JSON.parse(text); } catch { /* not JSON: keep the text */ }
        return { status: res.status, body };
    };
    /** Every mounted route, as a request that reaches its handler. */
    const doors = rest.getRoutes().map((r) => ({
        method: String(r.method).toUpperCase(),
        path: r.path.replace(/:type\b/, 'object').replace(/:\w+/g, 'x'),
    }));
    return { ask, doors };
}

const bootRejecting = (fault: () => unknown) =>
    boot({ kernelManager: { getOrCreate: async () => { throw fault(); } } });

const isMeta = (door: { path: string }) => /^\/api\/v1\/meta(\/|$)/.test(door.path);

describe('[#43215] a caller nobody could judge is not told "you are not signed in"', () => {
    it.each([
        ['with a code no ledger knows', starting],
        ['with no code', startingWithoutCode],
    ])('every /meta door answers the declared 503, %s', async (_label, fault) => {
        const { ask, doors } = bootRejecting(fault);
        const meta = doors.filter(isMeta);
        expect(meta).toContainEqual({ method: 'GET', path: '/api/v1/meta/object' });

        const answers = await Promise.all(meta.map(async (d) => ({ ...d, status: (await ask(d.method, d.path)).status })));
        expect(answers.filter((a) => a.status !== 503)).toEqual([]);
    });

    it('the /meta answer is the one the /data door gives for the same fault', async () => {
        const { ask } = bootRejecting(starting);
        const meta = await ask('GET', '/api/v1/meta/object');
        expect(meta).toMatchObject({ status: 503, body: { code: 'SERVICE_UNAVAILABLE' } });
        expect(meta).toEqual(await ask('GET', '/api/v1/data/account'));
    });

    it('the package door answers it in its own envelope', async () => {
        const { ask } = bootRejecting(starting);
        expect(await ask('POST', '/api/v1/packages/publish')).toMatchObject({
            status: 503, body: { success: false, error: { code: 'SERVICE_UNAVAILABLE' } },
        });
    });

    it('no mounted door answers 401 while the environment starts', async () => {
        const { ask, doors } = bootRejecting(starting);
        const answers = await Promise.all(doors.map(async (d) => ({ ...d, status: (await ask(d.method, d.path)).status })));
        expect(answers.filter((a) => a.status === 401)).toEqual([]);
    });
});

describe('[#43215] every other answer stays', () => {
    it.each([
        ['a plain error', () => new Error('boom')],
        ['a declared 4xx', () => Object.assign(new Error('no'), { statusCode: 403, code: 'PERMISSION_DENIED' })],
    ])('%s still fails closed: 401', async (_label, fault) => {
        const { ask } = bootRejecting(fault);
        expect(await ask('GET', '/api/v1/meta/object')).toMatchObject({ status: 401, body: { code: 'UNAUTHENTICATED' } });
        expect(await ask('POST', '/api/v1/packages/publish')).toMatchObject({ status: 401, body: { error: { code: 'UNAUTHENTICATED' } } });
    });

    it('a caller the server judged and found without a session is still 401', async () => {
        const { ask } = boot({ authServiceProvider: async () => ({ api: { getSession: async () => null } }) });
        expect(await ask('GET', '/api/v1/meta/object')).toMatchObject({ status: 401, body: { code: 'UNAUTHENTICATED' } });
    });

    it('a permission-store outage keeps the envelope the host answers it in', async () => {
        const { ask } = boot({
            authServiceProvider: async () => ({ api: { getSession: async () => ({ user: { id: 'u_1' } }) } }),
            objectQLProvider: async () => { throw new Error('store is down'); },
        });
        expect(await ask('GET', '/api/v1/meta/object')).toMatchObject({
            status: 503, body: { success: false, error: { code: 'SERVICE_UNAVAILABLE' } },
        });
    });
});

describe('[#43215] the guard', () => {
    const caught = (err: unknown): unknown => {
        try { return { returned: rethrowUnjudgedCallerFault(err) }; } catch (e) { return e; }
    };

    it('re-raises the producer\'s own object, in either spelling of the status', () => {
        for (const err of [starting(), { status: 500 }, { status: 599 }, new AuthzStoreUnavailableError('sys_member')]) {
            expect(caught(err)).toBe(err);
        }
    });

    it('answers "no context" for everything else', () => {
        for (const err of [new Error('boom'), { status: 499 }, { statusCode: 404 }, { status: 600 }, { status: '503' }, undefined, null]) {
            expect(caught(err)).toEqual({ returned: undefined });
        }
    });
});
