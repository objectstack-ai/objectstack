// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Authenticated answers are private to the caller, at both production HTTP
 * doors: `HonoServerPlugin` over a real socket (self-hosted) and
 * `createHonoApp` (hosted: no `http.server`, auth composed with
 * `registerRoutes: false`). The composition is real: ObjectQL over
 * sqlite-wasm, the REAL `AuthPlugin` signing members in through the same door,
 * the security and sharing plugins, the REST data routes and the dispatcher.
 *
 * The rule (`@objectstack/plugin-hono-server`'s `credentialed-answer-cache.ts`
 * is the authority): an answer under the API namespace to a request that
 * carried a credential (`Cookie`, `Authorization`, `X-Api-Key`,
 * `X-Admin-Session-Token`) carries `Cache-Control: private, no-store` unless
 * the handler set a policy that is already private (`private`, `no-store`) or
 * explicitly `public`, and its `Vary` names the credential headers beside the
 * values it already carried. A `304` is left as sent.
 *
 * What this pins, on each door (CORS on, admitting the test origin):
 *  1. a record read by id, signed in by cookie and by bearer token: `private,
 *     no-store`, and `Vary` holds `Cookie` and `Authorization` beside CORS's
 *     `Origin` and the `Accept-Encoding` the self-hosted server adds;
 *  2. a request carrying `X-Admin-Session-Token` gets the same policy, and
 *     `Vary` names that header too;
 *  3. the error answers such a caller gets (a missing record's `404`, a
 *     refused credential's `401`) carry the same policy;
 *  4. a handler-set private policy is kept: the metadata read's `private,
 *     no-cache`, so its revalidation still works;
 *  5. an anonymous answer keeps the headers it had: no `Cache-Control` added,
 *     no credential header in `Vary`.
 *
 * And on the self-hosted door with its API moved off `/api` (the REST base and
 * the dispatcher under `/v2api`, the auth service under `/v2auth`): the
 * answers under the moved bases carry the same policy, fed from
 * `HonoServerPlugin`'s `restConfig.api.basePath` and the auth service's base
 * path.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { ObjectKernel } from '@objectstack/core';
import { ObjectQLPlugin } from '@objectstack/objectql';
import { HonoServerPlugin } from '@objectstack/plugin-hono-server';
import { AuthManager, AuthPlugin } from '@objectstack/plugin-auth';
import { SecurityPlugin, appSecurityPluginOptions } from '@objectstack/plugin-security';
import { SharingServicePlugin } from '@objectstack/plugin-sharing';
import { PlatformObjectsPlugin } from '@objectstack/platform-objects/plugin';
import { AppPlugin, DefaultDatasourcePlugin, createDispatcherPlugin, createRestApiPlugin } from '@objectstack/runtime';
import { createHonoApp } from '@objectstack/hono';
import type { IHttpServer } from '@objectstack/spec/contracts';

const BOOT_TIMEOUT = 180_000;
const ORIGIN = 'http://localhost:3000';
const API = '/api/v1';
const SECRET = 'credentialed-answer-cache-conformance-secret-01';
const NOTE = 'cac_note';
const ALICE = { email: 'alice@credentialed-cache.test', password: 'alice-credentialed-cache-password-01', name: 'Alice' };

const APP: any = {
    manifest: { id: 'com.conformance.credentialedcache', name: 'Credentialed answer cache conformance', version: '1.0.0' },
    objects: [{ name: NOTE, label: 'Note', fields: { title: { type: 'text', label: 'Title' } } }],
};

interface Door {
    kernel: any;
    send: (path: string, init?: RequestInit) => Promise<Response>;
    /** The data and metadata API base (the dispatcher's prefix). */
    api: string;
    /** The session cookie the sign-in answer set, as a `Cookie` request header. */
    cookie: string;
    /** The bearer token the same sign-in answered. */
    token: string;
    /** A record Alice created. */
    noteId: string;
}

/** Where a moved self-hosted composition mounts its API. */
interface MovedBases {
    /** The REST base (`api.basePath`); the REST routes and the dispatcher serve `${rest}/v1`. */
    rest: string;
    /** The auth service's base path. */
    auth: string;
}

async function boot(opts: { hosted: boolean; moved?: MovedBases }): Promise<Door> {
    const api = opts.moved ? `${opts.moved.rest}/v1` : API;
    const authBase = opts.moved ? opts.moved.auth : `${API}/auth`;
    // CORS on, admitting the test origin (the two doors spell the list differently).
    const cors = { origins: [ORIGIN] };
    const hostedCors = { origin: [ORIGIN] };
    const kernel: any = new ObjectKernel({ logger: { level: 'silent' } } as any);
    await kernel.use(new ObjectQLPlugin());
    await kernel.use(new DefaultDatasourcePlugin({ driver: 'sqlite-wasm', config: { filename: ':memory:' } }));
    if (!opts.hosted) {
        await kernel.use(new HonoServerPlugin({
            port: 0,
            cors,
            ...(opts.moved ? { restConfig: { api: { basePath: opts.moved.rest } } as never } : {}),
        }));
    }
    await kernel.use(new AppPlugin(APP));
    await kernel.use(new PlatformObjectsPlugin());
    await kernel.use(new AuthPlugin({
        secret: SECRET,
        ...(opts.hosted ? { registerRoutes: false } : {}),
        ...(opts.moved ? { basePath: opts.moved.auth } : {}),
    } as never));
    await kernel.use(new SecurityPlugin(appSecurityPluginOptions(APP)));
    await kernel.use(new SharingServicePlugin());
    if (!opts.hosted) {
        // The `objectstack serve` composition: the REST data routes and the
        // dispatcher mount on the kernel's own server.
        await kernel.use(createRestApiPlugin(opts.moved ? { api: { api: { basePath: opts.moved.rest } } } as never : {}));
        await kernel.use(createDispatcherPlugin({ prefix: api }));
    }
    await kernel.bootstrap();

    let send: Door['send'];
    if (opts.hosted) {
        const app = createHonoApp({ kernel, prefix: API, cors: hostedCors });
        send = async (path, init) => app.request(`${ORIGIN}${path}`, init);
    } else {
        const server = kernel.getService('http.server') as IHttpServer;
        const base = `http://127.0.0.1:${server.getPort!()}`;
        send = (path, init) => fetch(`${base}${path}`, init);
    }

    const auth = await kernel.getServiceAsync('auth');
    const ticket = auth.stageOperatorProvisioning(ALICE.email);
    try {
        const signUp = await send(`${authBase}/sign-up/email`, {
            method: 'POST', headers: { 'Content-Type': 'application/json', origin: ORIGIN },
            body: JSON.stringify({ ...ALICE, [AuthManager.OPERATOR_PROVISIONING_TICKET_FIELD]: ticket }),
        });
        expect(signUp.status, await signUp.clone().text()).toBe(200);
    } finally {
        auth.clearOperatorProvisioning(ALICE.email);
    }
    const signIn = await send(`${authBase}/sign-in/email`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', origin: ORIGIN },
        body: JSON.stringify({ email: ALICE.email, password: ALICE.password }),
    });
    expect(signIn.status, await signIn.clone().text()).toBe(200);
    const cookie = signIn.headers.getSetCookie().map((line) => line.split(';')[0]).join('; ');
    expect(cookie, 'the sign-in answer set a session cookie').toContain('=');
    const token = ((await signIn.json()) as { token: string }).token;

    const created = await send(`${api}/data/${NOTE}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: ORIGIN, Authorization: `Bearer ${token}` },
        body: JSON.stringify({ title: 'private to the caller' }),
    });
    expect(created.status, await created.clone().text()).toBe(201);
    const body = (await created.json()) as any;
    const noteId = String((body?.data?.record ?? body?.record ?? body?.data ?? body)?.id);
    expect(noteId).toBeTruthy();
    return { kernel, send, api, cookie, token, noteId };
}

async function stop(door: Door | undefined): Promise<void> {
    if (!door) return;
    await Promise.race([door.kernel.shutdown(), new Promise<void>((resolve) => setTimeout(resolve, 10_000))]);
}

/** The `Vary` tokens of an answer, lower-cased. */
const varyOf = (res: Response): string[] =>
    (res.headers.get('vary') ?? '').split(',').map((t) => t.trim().toLowerCase()).filter(Boolean);

/**
 * Assert the private policy and the credential `Vary` on `res`. `compressing`:
 * the door encodes responses (the self-hosted server does, `createHonoApp`
 * does not), so its `Accept-Encoding` token must still be there: the credential
 * tokens are merged, never a replacement.
 */
function expectPrivateToCaller(res: Response, label: string, compressing: boolean): void {
    expect(res.headers.get('cache-control'), label).toBe('private, no-store');
    const vary = varyOf(res);
    expect(vary, label).toEqual(expect.arrayContaining(['cookie', 'authorization']));
    if (compressing) expect(vary, label).toContain('accept-encoding');
    // CORS's `Vary: Origin` for the admitted origin is merged, never replaced.
    expect(vary, label).toContain('origin');
    // Each token once.
    expect(new Set(vary).size, label).toBe(vary.length);
}

for (const shape of [{ hosted: false, label: 'self-hosted (HonoServerPlugin)' }, { hosted: true, label: 'hosted (createHonoApp)' }]) {
    describe(`authenticated answers are private to the caller — ${shape.label}`, () => {
        let door: Door;
        beforeAll(async () => { door = await boot({ hosted: shape.hosted }); }, BOOT_TIMEOUT);
        afterAll(async () => { await stop(door); });

        it('a record read by id with the session cookie: private, no-store; Vary on the credential', async () => {
            const res = await door.send(`${door.api}/data/${NOTE}/${door.noteId}`, {
                headers: { origin: ORIGIN, cookie: door.cookie, 'accept-encoding': 'gzip' },
            });
            expect(res.status, await res.clone().text()).toBe(200);
            // CORS admitted the origin, so its `Vary: Origin` is on the answer to merge with.
            expect(res.headers.get('access-control-allow-origin')).toBe(ORIGIN);
            expectPrivateToCaller(res, 'cookie GET by id', !shape.hosted);
        });

        it('a record read by id with an Authorization header: private, no-store; Vary on the credential', async () => {
            const res = await door.send(`${door.api}/data/${NOTE}/${door.noteId}`, {
                headers: { origin: ORIGIN, Authorization: `Bearer ${door.token}`, 'accept-encoding': 'gzip' },
            });
            expect(res.status, await res.clone().text()).toBe(200);
            expectPrivateToCaller(res, 'bearer GET by id', !shape.hosted);
        });

        it('a request carrying X-Admin-Session-Token: private, no-store; Vary names that header too', async () => {
            const res = await door.send(`${door.api}/data/${NOTE}/${door.noteId}`, {
                headers: { origin: ORIGIN, 'x-admin-session-token': 'not-an-admin-session', 'accept-encoding': 'gzip' },
            });
            expect(res.status, await res.clone().text()).toBe(401);
            expectPrivateToCaller(res, 'admin session token', !shape.hosted);
            expect(varyOf(res)).toContain('x-admin-session-token');
        });

        it('the error answers a credentialed caller gets carry the same policy', async () => {
            const missing = await door.send(`${door.api}/data/${NOTE}/does_not_exist`, {
                headers: { origin: ORIGIN, cookie: door.cookie, 'accept-encoding': 'gzip' },
            });
            expect(missing.status, await missing.clone().text()).toBe(404);
            expectPrivateToCaller(missing, 'missing record 404', !shape.hosted);

            const refused = await door.send(`${door.api}/data/${NOTE}/${door.noteId}`, {
                headers: { origin: ORIGIN, Authorization: 'Bearer not-a-session-token', 'accept-encoding': 'gzip' },
            });
            expect(refused.status, await refused.clone().text()).toBe(401);
            expectPrivateToCaller(refused, 'refused credential 401', !shape.hosted);
        });

        it('a handler-set private policy is kept: the metadata read keeps private, no-cache', async () => {
            const res = await door.send(`${door.api}/meta/object/${NOTE}`, {
                headers: { origin: ORIGIN, cookie: door.cookie, 'accept-encoding': 'gzip' },
            });
            expect(res.status, await res.clone().text()).toBe(200);
            expect(res.headers.get('cache-control')).toBe('private, no-cache');
            expect(varyOf(res)).toEqual(expect.arrayContaining(['cookie', 'authorization']));
        });

        it('an anonymous answer keeps its headers: no Cache-Control added, no credential header in Vary', async () => {
            const res = await door.send(`${door.api}/data/${NOTE}/${door.noteId}`, {
                headers: { origin: ORIGIN, 'accept-encoding': 'gzip' },
            });
            expect(res.status).toBe(401);
            expect(res.headers.get('cache-control')).toBeNull();
            expect(varyOf(res)).not.toContain('cookie');
            expect(varyOf(res)).not.toContain('authorization');
        });
    });
}

describe('authenticated answers are private to the caller — self-hosted with the API moved off /api', () => {
    let door: Door;
    const MOVED: MovedBases = { rest: '/v2api', auth: '/v2auth' };
    beforeAll(async () => { door = await boot({ hosted: false, moved: MOVED }); }, BOOT_TIMEOUT);
    afterAll(async () => { await stop(door); });

    it('a record read under the moved REST base: private, no-store; Vary on the credential', async () => {
        expect(door.api).toBe('/v2api/v1');
        const res = await door.send(`${door.api}/data/${NOTE}/${door.noteId}`, {
            headers: { origin: ORIGIN, cookie: door.cookie, 'accept-encoding': 'gzip' },
        });
        expect(res.status, await res.clone().text()).toBe(200);
        expectPrivateToCaller(res, 'moved base GET by id', true);
    });

    it('the session read under the moved auth base keeps its own no-store, and Vary names the credential', async () => {
        const res = await door.send(`${MOVED.auth}/get-session`, {
            headers: { origin: ORIGIN, cookie: door.cookie, 'accept-encoding': 'gzip' },
        });
        expect(res.status, await res.clone().text()).toBe(200);
        // The auth service sets `no-store` itself, which is kept; the credential
        // `Vary` is the lane's, so it says the moved auth base is covered.
        expect(res.headers.get('cache-control')).toBe('no-store');
        expect(varyOf(res)).toEqual(expect.arrayContaining(['cookie', 'authorization', 'origin']));
    });

    it('an anonymous answer under the moved base keeps its headers', async () => {
        const res = await door.send(`${door.api}/data/${NOTE}/${door.noteId}`, {
            headers: { origin: ORIGIN, 'accept-encoding': 'gzip' },
        });
        expect(res.status).toBe(401);
        expect(res.headers.get('cache-control')).toBeNull();
        expect(varyOf(res)).not.toContain('cookie');
    });
});
