// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#40893] The task and note delete doors on the hosted shape: `createHonoApp`
 * over a kernel with NO `http.server` (a hosted tenant kernel owns no socket),
 * the REAL `AuthPlugin` composed with `registerRoutes: false`, the real
 * security and sharing plugins, over a real store. Every credential is a real
 * better-auth session, signed in through the same transport.
 *
 * What this pins:
 *  1. on the hosted shape neither door answers a route miss; a member removes
 *     their own task and their own note, each answered 200 and each gone from
 *     the store; the task's assignee is refused 403 PERMISSION_DENIED, a member
 *     who cannot read the note is answered 404 RECORD_NOT_FOUND, an anonymous
 *     caller 401, and the row stays;
 *  2. the hosted door and the self-hosted mount answer the same refusals with
 *     the same bytes, because the member runs the very registration the mount
 *     runs.
 *
 * The `/work` domain's own claim, gates and faults are pinned on the real
 * dispatcher in `packages/runtime/src/domains/own-door-bridge.test.ts`; the
 * agent refusal in `plugin-auth/src/task-note-doors.test.ts`.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { ObjectKernel } from '@objectstack/core';
import { ObjectQLPlugin } from '@objectstack/objectql';
import { HonoServerPlugin } from '@objectstack/plugin-hono-server';
import { AuthManager, AuthPlugin } from '@objectstack/plugin-auth';
import { SecurityPlugin, appSecurityPluginOptions } from '@objectstack/plugin-security';
import { SharingServicePlugin } from '@objectstack/plugin-sharing';
import { PlatformObjectsPlugin } from '@objectstack/platform-objects/plugin';
import { AppPlugin, DefaultDatasourcePlugin } from '@objectstack/runtime';
import { createHonoApp } from '@objectstack/hono';
import type { IHttpServer } from '@objectstack/spec/contracts';

const BOOT_TIMEOUT = 180_000;
const ORIGIN = 'http://localhost:3000';
const API = '/api/v1';
const SYS = { isSystem: true } as const;
const SECRET = 'task-note-doors-conformance-secret-01';
const ALICE = { email: 'alice@task-note-doors.test', password: 'alice-task-note-doors-password-40893', name: 'Alice' };
const BOB = { email: 'bob@task-note-doors.test', password: 'bob-task-note-doors-password-40893', name: 'Bob' };

const APP: any = {
    manifest: { id: 'com.conformance.tasknotedoors', name: 'Task and note doors conformance', version: '1.0.0' },
    objects: [],
};

interface Door {
    kernel: any;
    engine: any;
    send: (path: string, init?: RequestInit) => Promise<Response>;
    aliceToken: string;
    bobToken: string;
    aliceId: string;
    bobId: string;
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
    await kernel.bootstrap();

    let send: Door['send'];
    if (opts.hosted) {
        let server: unknown;
        try { server = kernel.getService('http.server'); } catch { server = undefined; }
        expect(server, 'the hosted shape owns no socket').toBeUndefined();
        const app = createHonoApp({ kernel, prefix: API, cors: false });
        send = async (path, init) => app.request(`${ORIGIN}${path}`, init);
    } else {
        const server = kernel.getService('http.server') as IHttpServer;
        const base = `http://127.0.0.1:${server.getPort!()}`;
        send = (path, init) => fetch(`${base}${path}`, init);
    }

    const engine = await kernel.getServiceAsync('objectql');
    const auth = await kernel.getServiceAsync('auth');
    const door: Door = { kernel, engine, send, aliceToken: '', bobToken: '', aliceId: '', bobId: '' };
    door.aliceToken = await provision(door, auth, ALICE);
    door.bobToken = await provision(door, auth, BOB);
    door.aliceId = await userIdOf(engine, ALICE.email);
    door.bobId = await userIdOf(engine, BOB.email);
    return door;
}

async function stop(door: Door | undefined): Promise<void> {
    if (!door) return;
    await Promise.race([door.kernel.shutdown(), new Promise<void>((resolve) => setTimeout(resolve, 10_000))]);
}

async function provision(door: Door, auth: any, who: { email: string; password: string; name: string }): Promise<string> {
    const ticket = auth.stageOperatorProvisioning(who.email);
    let signUp: Response;
    try {
        signUp = await door.send(`${API}/auth/sign-up/email`, {
            method: 'POST', headers: { 'Content-Type': 'application/json', origin: ORIGIN },
            body: JSON.stringify({ ...who, [AuthManager.OPERATOR_PROVISIONING_TICKET_FIELD]: ticket }),
        });
    } finally {
        auth.clearOperatorProvisioning(who.email);
    }
    expect(signUp.status, await signUp.clone().text()).toBe(200);
    const signIn = await door.send(`${API}/auth/sign-in/email`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', origin: ORIGIN },
        body: JSON.stringify({ email: who.email, password: who.password }),
    });
    expect(signIn.status, await signIn.clone().text()).toBe(200);
    return ((await signIn.json()) as { token: string }).token;
}

async function userIdOf(engine: any, email: string): Promise<string> {
    const row = await engine.findOne('sys_user', { where: { email }, context: SYS });
    expect(row?.id, `${email} provisioned`).toBeTruthy();
    return String(row.id);
}

/** Both doors echo the caller's request id, so a comparison of their headers sends one. */
const REQUEST_ID = { 'x-request-id': 'conformance' };

const as = (token: string | undefined, init: RequestInit = {}): RequestInit => ({
    ...init,
    headers: { 'content-type': 'application/json', ...REQUEST_ID, origin: ORIGIN, ...(token ? { Authorization: `Bearer ${token}` } : {}) },
});

const recordOf = (body: any) => body?.data?.record ?? body?.record ?? body?.data ?? body;

/** A row Alice creates through the data door. */
async function createAsAlice(door: Door, object: 'sys_task' | 'sys_note', fields: Record<string, unknown>): Promise<string> {
    const res = await door.send(`${API}/data/${object}`, as(door.aliceToken, { method: 'POST', body: JSON.stringify(fields) }));
    expect(res.status, await res.clone().text()).toBe(201);
    const id = recordOf(await res.json())?.id;
    expect(id, `the ${object} row carries an id`).toBeTruthy();
    return String(id);
}

const stored = (door: Door, object: string, id: string) => door.engine.findOne(object, { where: { id }, context: SYS });

const TRANSPORT_HEADERS = new Set(['date', 'connection', 'keep-alive', 'content-length', 'transfer-encoding', 'content-encoding', 'vary']);
async function snapshot(res: Response) {
    return {
        status: res.status,
        headers: [...res.headers.entries()].filter(([k]) => !TRANSPORT_HEADERS.has(k)),
        body: await res.text(),
    };
}

describe('[#40893] the task and note delete doors answer on the hosted shape (createHonoApp, no http.server, AuthPlugin registerRoutes: false)', () => {
    let door: Door;
    beforeAll(async () => { door = await boot({ hosted: true }); }, BOOT_TIMEOUT);
    afterAll(async () => { await stop(door); });

    it('neither door answers a route miss; anonymous is 401 UNAUTHENTICATED', async () => {
        for (const path of [`${API}/work/tasks/t_missing`, `${API}/work/notes/n_missing`]) {
            const res = await door.send(path, as(undefined, { method: 'DELETE' }));
            const body = await res.text();
            expect(body, path).not.toContain('ROUTE_NOT_FOUND');
            expect(body, path).not.toContain('ENDPOINT_NOT_FOUND');
            expect(res.status, `${path}: ${body}`).toBe(401);
            expect(JSON.parse(body).error.code).toBe('UNAUTHENTICATED');
        }
    });

    it('the assignee is refused 403 PERMISSION_DENIED and anonymous 401 on a task; the owner then removes it: 200 { id, deleted: true }', async () => {
        const id = await createAsAlice(door, 'sys_task', { title: 'Alice: assigned to Bob', assignee_id: door.bobId });
        expect(await stored(door, 'sys_task', id)).toMatchObject({ owner_id: door.aliceId, assignee_id: door.bobId });

        const bob = await door.send(`${API}/work/tasks/${id}`, as(door.bobToken, { method: 'DELETE' }));
        expect(bob.status, await bob.clone().text()).toBe(403);
        expect(((await bob.json()) as any).error.code).toBe('PERMISSION_DENIED');

        const anonymous = await door.send(`${API}/work/tasks/${id}`, as(undefined, { method: 'DELETE' }));
        expect(anonymous.status).toBe(401);
        expect(await stored(door, 'sys_task', id)).toMatchObject({ id });

        const alice = await door.send(`${API}/work/tasks/${id}`, as(door.aliceToken, { method: 'DELETE' }));
        expect(alice.status, await alice.clone().text()).toBe(200);
        expect(await alice.json()).toEqual({ success: true, data: { id, deleted: true } });
        expect(await stored(door, 'sys_task', id)).toBeFalsy();
    });

    it('a member who cannot read the note is answered 404 RECORD_NOT_FOUND; the owner then removes it: 200 { id, deleted: true }', async () => {
        const id = await createAsAlice(door, 'sys_note', { title: 'Alice: private scratch' });

        const bob = await door.send(`${API}/work/notes/${id}`, as(door.bobToken, { method: 'DELETE' }));
        expect(bob.status, await bob.clone().text()).toBe(404);
        expect(((await bob.json()) as any).error.code).toBe('RECORD_NOT_FOUND');
        expect(await stored(door, 'sys_note', id)).toMatchObject({ id, owner_id: door.aliceId });

        const alice = await door.send(`${API}/work/notes/${id}`, as(door.aliceToken, { method: 'DELETE' }));
        expect(alice.status, await alice.clone().text()).toBe(200);
        expect(await alice.json()).toEqual({ success: true, data: { id, deleted: true } });
        expect(await stored(door, 'sys_note', id)).toBeFalsy();
    });
});

describe('[#40893] the hosted door and the self-hosted mount answer the same refusal with the same bytes', () => {
    let hosted: Door;
    let selfHosted: Door;
    beforeAll(async () => {
        hosted = await boot({ hosted: true });
        selfHosted = await boot({ hosted: false });
    }, BOOT_TIMEOUT);
    afterAll(async () => { await stop(hosted); await stop(selfHosted); });

    it('anonymous, an unknown row and a query parameter are byte-identical at the mount and at the hosted door', async () => {
        const cases: Array<[label: string, path: string, init: (d: Door) => RequestInit]> = [
            ['anonymous task delete', `${API}/work/tasks/t_missing`, () => as(undefined, { method: 'DELETE' })],
            ['anonymous note delete', `${API}/work/notes/n_missing`, () => as(undefined, { method: 'DELETE' })],
            ['an unknown task', `${API}/work/tasks/t_missing`, (d) => as(d.aliceToken, { method: 'DELETE' })],
            ['an unknown note', `${API}/work/notes/n_missing`, (d) => as(d.aliceToken, { method: 'DELETE' })],
            ['a query parameter', `${API}/work/tasks/t_missing?hard=1`, (d) => as(d.aliceToken, { method: 'DELETE' })],
        ];
        for (const [label, path, init] of cases) {
            const viaHosted = await snapshot(await hosted.send(path, init(hosted)));
            const viaMount = await snapshot(await selfHosted.send(path, init(selfHosted)));
            expect(viaHosted.status, label).not.toBe(405);
            expect(viaHosted.body, label).not.toContain('ROUTE_NOT_FOUND');
            expect(viaHosted, label).toEqual(viaMount);
        }
    });
});
