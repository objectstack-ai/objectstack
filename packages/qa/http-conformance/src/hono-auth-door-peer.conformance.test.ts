// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Every door of `createHonoApp` that hands a request to the auth service
 * carries the transport peer the app's one reader reports.
 *
 * ## The rule
 *
 * `createHonoApp` reads the connecting peer with one reader: the host's
 * `transportPeerAddress` when it supplied one, else the Node socket. The
 * `${prefix}/auth/*` mount hands that peer to the auth service's
 * `handleRequest`; every other door that reaches the auth service hands it the
 * same value, through the seam the dispatcher reads
 * (`IHttpRequest.remoteAddress` on the request it is given). With no peer
 * reported, the request carries none, never a value made up here.
 *
 * ## The doors these rows drive
 *
 * - the auth mount answers itself: one `handleRequest` call;
 * - the auth mount disclaims a 404 and the `${prefix}/*` catch-all hands the
 *   request to the real dispatcher, whose `/auth` domain calls the auth
 *   service again: two calls, and the second is the catch-all's.
 *
 * The call COUNT is asserted first in every row, so a row cannot go green
 * through a path other than the one it names.
 *
 * ## Why this lives HERE
 *
 * `packages/adapters/hono` aliases `@objectstack/runtime` to a stub for its
 * whole suite, so the real dispatcher's read of the request is observable only
 * on a constructed boot: `@objectstack/hono` is this checkout's adapter SOURCE
 * and `@objectstack/runtime` the real package, as in the sibling
 * `hono-*.conformance.test.ts` files. The adapter-local pins
 * (`hono-auth-owned-404.test.ts`) drive each door against the stub, the
 * mount's dispatcher fallback included.
 */

import { describe, it, expect } from 'vitest';
import { LiteKernel } from '@objectstack/core';
import { createHonoApp, type ObjectStackHonoOptions } from '@objectstack/hono';

const PREFIX = '/api/v1';
/** A caller as `@hono/node-server` reports the socket peer. */
const SOCKET_PEER = { incoming: { socket: { remoteAddress: '203.0.113.7' } } };

/**
 * A real `LiteKernel` carrying an `auth` service in the shape the kernel
 * registers (no `ownsRoute`, so a 404 is disclaimed), and the adapter's own
 * real `HttpDispatcher` behind `createHonoApp`. Records the transport each
 * `handleRequest` call was handed.
 */
async function bootApp(status: number, app: Partial<ObjectStackHonoOptions> = {}) {
    const transports: unknown[] = [];
    const kernel = new LiteKernel();
    kernel.use({
        metadata: { name: 'test-auth-peer', version: '1.0.0' },
        init: (c: any) => c.registerService('auth', {
            handleRequest: async (_req: Request, transport?: unknown) => {
                transports.push(transport);
                return new Response(JSON.stringify({ code: status === 404 ? 'NOT_FOUND' : 'OK' }), {
                    status,
                    headers: { 'Content-Type': 'application/json' },
                });
            },
        }),
    } as any);
    await kernel.bootstrap();
    return { app: createHonoApp({ kernel: kernel as any, prefix: PREFIX, ...app }), transports };
}

describe('every door into the auth service carries the transport peer', () => {
    it('the auth mount hands the service the Node socket peer (control)', async () => {
        const { app, transports } = await bootApp(200);
        await app.request(`http://localhost${PREFIX}/auth/get-session`, {}, SOCKET_PEER);

        expect(transports).toHaveLength(1);
        expect(transports[0]).toEqual({ remoteAddress: '203.0.113.7' });
    }, 30_000);

    it('the dispatcher catch-all hands the service the Node socket peer', async () => {
        const { app, transports } = await bootApp(404);
        const res = await app.request(`http://localhost${PREFIX}/auth/me/permissions`, {}, SOCKET_PEER);

        expect(transports).toHaveLength(2);
        expect(res.status).toBe(404);
        expect(transports[1]).toEqual({ remoteAddress: '203.0.113.7' });
    }, 30_000);

    it('the dispatcher catch-all hands the service the host reader\'s peer, and only it', async () => {
        const { app, transports } = await bootApp(404, { transportPeerAddress: () => '198.51.100.23' });
        await app.request(`http://localhost${PREFIX}/auth/me/permissions`, {}, SOCKET_PEER);

        expect(transports).toHaveLength(2);
        expect(transports[0]).toEqual({ remoteAddress: '198.51.100.23' });
        expect(transports[1]).toEqual({ remoteAddress: '198.51.100.23' });
    }, 30_000);

    it('with no reader and no socket, neither door hands the service a peer', async () => {
        const { app, transports } = await bootApp(404);
        await app.request(`http://localhost${PREFIX}/auth/me/permissions`);

        expect(transports).toHaveLength(2);
        expect(transports[0]).toEqual({});
        expect(transports[1]).toEqual({});
    }, 30_000);

    it('a host reader that reports none leaves both doors without a peer, the Node socket included', async () => {
        const { app, transports } = await bootApp(404, { transportPeerAddress: () => undefined });
        await app.request(`http://localhost${PREFIX}/auth/me/permissions`, {}, SOCKET_PEER);

        expect(transports).toHaveLength(2);
        expect(transports[0]).toEqual({});
        expect(transports[1]).toEqual({});
    }, 30_000);
});
