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
 * is the authority): an `/api` answer to a request that carried a credential
 * (`Cookie`, `Authorization`, `X-Api-Key`) carries
 * `Cache-Control: private, no-store` unless the handler set a policy that is
 * already private (`private`, `no-store`) or explicitly `public`, and its
 * `Vary` names the credential headers beside the values it already carried.
 *
 * What this pins, on each door:
 *  1. a record read by id, signed in by cookie and by bearer token: `private,
 *     no-store`, and `Vary` holds `Cookie` and `Authorization` beside the
 *     `Accept-Encoding` the self-hosted server adds;
 *  2. the error answers such a caller gets (a missing record's `404`, a
 *     refused credential's `401`) carry the same policy;
 *  3. a handler-set private policy is kept: the metadata read's `private,
 *     no-cache`, so its revalidation still works;
 *  4. an anonymous answer keeps the headers it had: no `Cache-Control` added,
 *     no credential header in `Vary`.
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
    /** The session cookie the sign-in answer set, as a `Cookie` request header. */
    cookie: string;
    /** The bearer token the same sign-in answered. */
    token: string;
    /** A record Alice created. */
    noteId: string;
}

async function boot(opts: { hosted: boolean }): Promise<Door> {
    const kernel: any = new ObjectKernel({ logger: { level: 'silent' } } as any);
    await kernel.use(new ObjectQLPlugin());
    await kernel.use(new DefaultDatasourcePlugin({ driver: 'sqlite-wasm', config: { filename: ':memory:' } }));
    if (!opts.hosted) await kernel.use(new HonoServerPlugin({ port: 0, cors: false }));
    await kernel.use(new AppPlugin(APP));
    await kernel.use(new PlatformObjectsPlugin());
    await kernel.use(new AuthPlugin({ secret: SECRET, ...(opts.hosted ? { registerRoutes: false } : {}) } as never));
    await kernel.use(new SecurityPlugin(appSecurityPluginOptions(APP)));
    await kernel.use(new SharingServicePlugin());
    if (!opts.hosted) {
        // The `objectstack serve` composition: the REST data routes and the
        // dispatcher mount on the kernel's own server.
        await kernel.use(createRestApiPlugin({}));
        await kernel.use(createDispatcherPlugin({ prefix: API }));
    }
    await kernel.bootstrap();

    let send: Door['send'];
    if (opts.hosted) {
        const app = createHonoApp({ kernel, prefix: API, cors: false });
        send = async (path, init) => app.request(`${ORIGIN}${path}`, init);
    } else {
        const server = kernel.getService('http.server') as IHttpServer;
        const base = `http://127.0.0.1:${server.getPort!()}`;
        send = (path, init) => fetch(`${base}${path}`, init);
    }

    const auth = await kernel.getServiceAsync('auth');
    const ticket = auth.stageOperatorProvisioning(ALICE.email);
    try {
        const signUp = await send(`${API}/auth/sign-up/email`, {
            method: 'POST', headers: { 'Content-Type': 'application/json', origin: ORIGIN },
            body: JSON.stringify({ ...ALICE, [AuthManager.OPERATOR_PROVISIONING_TICKET_FIELD]: ticket }),
        });
        expect(signUp.status, await signUp.clone().text()).toBe(200);
    } finally {
        auth.clearOperatorProvisioning(ALICE.email);
    }
    const signIn = await send(`${API}/auth/sign-in/email`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', origin: ORIGIN },
        body: JSON.stringify({ email: ALICE.email, password: ALICE.password }),
    });
    expect(signIn.status, await signIn.clone().text()).toBe(200);
    const cookie = signIn.headers.getSetCookie().map((line) => line.split(';')[0]).join('; ');
    expect(cookie, 'the sign-in answer set a session cookie').toContain('=');
    const token = ((await signIn.json()) as { token: string }).token;

    const created = await send(`${API}/data/${NOTE}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: ORIGIN, Authorization: `Bearer ${token}` },
        body: JSON.stringify({ title: 'private to the caller' }),
    });
    expect(created.status, await created.clone().text()).toBe(201);
    const body = (await created.json()) as any;
    const noteId = String((body?.data?.record ?? body?.record ?? body?.data ?? body)?.id);
    expect(noteId).toBeTruthy();
    return { kernel, send, cookie, token, noteId };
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
    // Each token once.
    expect(new Set(vary).size, label).toBe(vary.length);
}

for (const shape of [{ hosted: false, label: 'self-hosted (HonoServerPlugin)' }, { hosted: true, label: 'hosted (createHonoApp)' }]) {
    describe(`authenticated answers are private to the caller — ${shape.label}`, () => {
        let door: Door;
        beforeAll(async () => { door = await boot({ hosted: shape.hosted }); }, BOOT_TIMEOUT);
        afterAll(async () => { await stop(door); });

        it('a record read by id with the session cookie: private, no-store; Vary on the credential', async () => {
            const res = await door.send(`${API}/data/${NOTE}/${door.noteId}`, {
                headers: { origin: ORIGIN, cookie: door.cookie, 'accept-encoding': 'gzip' },
            });
            expect(res.status, await res.clone().text()).toBe(200);
            expectPrivateToCaller(res, 'cookie GET by id', !shape.hosted);
        });

        it('a record read by id with an Authorization header: private, no-store; Vary on the credential', async () => {
            const res = await door.send(`${API}/data/${NOTE}/${door.noteId}`, {
                headers: { origin: ORIGIN, Authorization: `Bearer ${door.token}`, 'accept-encoding': 'gzip' },
            });
            expect(res.status, await res.clone().text()).toBe(200);
            expectPrivateToCaller(res, 'bearer GET by id', !shape.hosted);
        });

        it('the error answers a credentialed caller gets carry the same policy', async () => {
            const missing = await door.send(`${API}/data/${NOTE}/does_not_exist`, {
                headers: { origin: ORIGIN, cookie: door.cookie, 'accept-encoding': 'gzip' },
            });
            expect(missing.status, await missing.clone().text()).toBe(404);
            expectPrivateToCaller(missing, 'missing record 404', !shape.hosted);

            const refused = await door.send(`${API}/data/${NOTE}/${door.noteId}`, {
                headers: { origin: ORIGIN, Authorization: 'Bearer not-a-session-token', 'accept-encoding': 'gzip' },
            });
            expect(refused.status, await refused.clone().text()).toBe(401);
            expectPrivateToCaller(refused, 'refused credential 401', !shape.hosted);
        });

        it('a handler-set private policy is kept: the metadata read keeps private, no-cache', async () => {
            const res = await door.send(`${API}/meta/object/${NOTE}`, {
                headers: { origin: ORIGIN, cookie: door.cookie, 'accept-encoding': 'gzip' },
            });
            expect(res.status, await res.clone().text()).toBe(200);
            expect(res.headers.get('cache-control')).toBe('private, no-cache');
            expect(varyOf(res)).toEqual(expect.arrayContaining(['cookie', 'authorization']));
        });

        it('an anonymous answer keeps its headers: no Cache-Control added, no credential header in Vary', async () => {
            const res = await door.send(`${API}/data/${NOTE}/${door.noteId}`, {
                headers: { origin: ORIGIN, 'accept-encoding': 'gzip' },
            });
            expect(res.status).toBe(401);
            expect(res.headers.get('cache-control')).toBeNull();
            expect(varyOf(res)).not.toContain('cookie');
            expect(varyOf(res)).not.toContain('authorization');
        });
    });
}
