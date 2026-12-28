// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `POST /keys` on a real kernel: a key is handed out only while the session
 * that asked for it still holds in the store.
 *
 * The auth service is the real one with its shipped defaults, and the session
 * is ended by a write on the driver, so the store alone holds the answer. For
 * a cookie and for a bearer token:
 *
 *  - a session that has ended in the store gets `401` and no key, and leaves no
 *    key row that authenticates;
 *  - control: a session that holds gets its key, and the key authenticates.
 *
 * `keys-mint-interactive-session.pin.test.ts` holds the door's other answers.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ObjectKernel } from '@objectstack/core';
import { ObjectQLPlugin } from '@objectstack/objectql';
import { AuthPlugin } from '@objectstack/plugin-auth';
import { HonoServerPlugin } from '@objectstack/plugin-hono-server';
import { SecurityPlugin, appSecurityPluginOptions } from '@objectstack/plugin-security';
import { SharingServicePlugin } from '@objectstack/plugin-sharing';
import { PlatformObjectsPlugin } from '@objectstack/platform-objects/plugin';
import { AppPlugin } from '../app-plugin.js';
import { DefaultDatasourcePlugin } from '../default-datasource-plugin.js';
import { createDispatcherPlugin } from '../dispatcher-plugin.js';
// Paid at collection, not inside the boot's clock: the app plugin's reach loads it lazily.
import '@objectstack/metadata';

const BOOT_TIMEOUT = 180_000;
const ORIGIN = 'http://localhost:3000';
const API = `${ORIGIN}/api/v1`;
const SYSTEM = { isSystem: true };
/** `AuthPlugin`'s dev-admin defaults (`OS_SEED_ADMIN_*` unset). */
const OWNER = { email: 'admin@objectos.ai', password: 'admin123' };
const APP: any = { manifest: { id: 'com.pin.keysessionstore', name: 'Key session pins', version: '1.0.0' }, objects: [] };
const ENV = ['NODE_ENV', 'OS_AUTH_SESSION_READ_CACHE_TTL_MS'] as const;

const saved = Object.fromEntries(ENV.map((key) => [key, process.env[key]]));
let kernel: any;
let engine: any;
let app: any;

beforeAll(async () => {
    process.env.NODE_ENV = 'development'; // the dev-admin seed, as `objectstack dev` arms it
    delete process.env.OS_AUTH_SESSION_READ_CACHE_TTL_MS;
    kernel = new ObjectKernel();
    await kernel.use(new ObjectQLPlugin());
    await kernel.use(new DefaultDatasourcePlugin({ driver: 'sqlite-wasm', config: { filename: ':memory:' } }));
    await kernel.use(new HonoServerPlugin({ port: 0 }));
    await kernel.use(new AppPlugin(APP));
    await kernel.use(new PlatformObjectsPlugin());
    await kernel.use(new AuthPlugin({ secret: 'key-session-in-store-pin-secret-0001' }));
    await kernel.use(new SecurityPlugin(appSecurityPluginOptions(APP)));
    await kernel.use(new SharingServicePlugin());
    await kernel.use(createDispatcherPlugin({}));
    await kernel.bootstrap();
    engine = await kernel.getServiceAsync('objectql');
    app = (await kernel.getServiceAsync('http-server')).getRawApp();
}, BOOT_TIMEOUT);

afterAll(async () => {
    try { await kernel?.shutdown?.(); } catch { /* best-effort */ }
    for (const key of ENV) {
        if (saved[key] === undefined) delete process.env[key];
        else process.env[key] = saved[key];
    }
}, 60_000);

type Credential = 'cookie' | 'bearer';

/** Sign in, and make one request as a client does, so the server has met the session. */
async function signIn(credential: Credential) {
    const res: Response = await app.request(`${API}/auth/sign-in/email`, {
        method: 'POST', headers: { 'content-type': 'application/json', origin: ORIGIN }, body: JSON.stringify(OWNER),
    });
    expect(res.status, await res.clone().text()).toBe(200);
    const { token } = (await res.json()) as { token: string };
    const cookie = res.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
    const headers: Record<string, string> = credential === 'cookie' ? { cookie } : { authorization: `Bearer ${token}` };
    expect((await app.request(`${API}/packages`, { headers })).status).toBe(200);
    const [session] = await engine.find('sys_session', { where: { token }, limit: 1, context: SYSTEM });
    expect(session?.id).toBeTruthy();
    return { headers, sessionId: session.id as string };
}

async function mint(headers: Record<string, string>, name: string) {
    const res: Response = await app.request(`${API}/keys`, {
        method: 'POST', headers: { ...headers, 'content-type': 'application/json', origin: ORIGIN }, body: JSON.stringify({ name }),
    });
    const rows = await engine.find('sys_api_key', { where: { name }, context: SYSTEM });
    return { status: res.status, body: (await res.json()) as any, live: rows.filter((row: any) => !row.revoked) };
}

const ENDINGS: Array<[string, (sessionId: string) => Promise<unknown>]> = [
    ['revoked', (id) => engine.getDriver('sys_session').update('sys_session', id, {
        revoked_at: new Date(), expires_at: new Date(Date.now() - 1000), revoke_reason: 'admin_password_reset',
    })],
    ['deleted', (id) => engine.getDriver('sys_session').delete('sys_session', id)],
];

describe.each<Credential>(['cookie', 'bearer'])('POST /keys, asked with a session %s', (credential) => {
    it.each(ENDINGS)('a session %s in the store: 401, no key in the answer, no live row', async (how, end) => {
        const { headers, sessionId } = await signIn(credential);
        await end(sessionId);
        const minted = await mint(headers, `${credential}-${how}`);
        expect(minted.status, JSON.stringify(minted.body)).toBe(401);
        expect(minted.body?.error?.code).toBe('UNAUTHENTICATED');
        expect(JSON.stringify(minted.body)).not.toContain('osk_');
        expect(minted.live).toEqual([]);
    });

    it('control: a session that holds gets its key, and the key authenticates', async () => {
        const { headers } = await signIn(credential);
        const minted = await mint(headers, `${credential}-live`);
        expect(minted.status, JSON.stringify(minted.body)).toBe(201);
        expect(minted.live).toHaveLength(1);
        expect((await app.request(`${API}/packages`, { headers: { 'x-api-key': minted.body.data.key } })).status).toBe(200);
    });
});
