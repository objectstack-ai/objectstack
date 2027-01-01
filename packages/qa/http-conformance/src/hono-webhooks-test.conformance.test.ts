// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#40711] The webhook test-send door through BOTH doors, on the REAL
 * plugin-webhooks member — the same two-door shape as
 * `hono-webhooks-redeliver.conformance.test.ts`, whose fixture this file
 * mirrors:
 *
 *  - THE SELF-HOSTED DOOR: a kernel with a real `HonoServerPlugin` (port 0), on
 *    whose raw app `WebhookOutboxPlugin` mounts `POST /api/v1/webhooks/test`
 *    itself, driven over a real socket.
 *  - THE HOSTED DOOR: a kernel with NO `http.server`, under the real
 *    `createHonoApp`, whose catch-all hands the request to the real
 *    `HttpDispatcher` and its `/webhooks/test` domain, which forwards it to the
 *    real `webhooks` slot's `handleTest`.
 *
 * The send's own path (egress guard, signing, the delivery row on a real
 * engine and dispatcher) is pinned in plugin-webhooks'
 * `webhook-test-send.test.ts`; here the delivery is read back as attempted.
 *
 * What this pins:
 *  1. the hosted door reaches the member: an authenticated `POST` enqueues one
 *     `webhook.test` delivery in the caller's organization — so the JSON body
 *     crossed the catch-all unread;
 *  2. every refusal (anonymous first) answers the same status, headers and
 *     bytes at both doors, and enqueues nothing;
 *  3. method: the hosted door claims `POST` alone;
 *  4. absence: with no plugin-webhooks the hosted door answers `501
 *     NOT_IMPLEMENTED`, never `ROUTE_NOT_FOUND`.
 */

import { describe, it, expect, afterEach, vi } from 'vitest';
import { LiteKernel } from '@objectstack/core';
import type { Plugin, PluginContext } from '@objectstack/core';
import { assertEngineFindOnePredicate } from '@objectstack/objectql';
import { HonoServerPlugin } from '@objectstack/plugin-hono-server';
import { WebhookOutboxPlugin } from '@objectstack/plugin-webhooks';
import { MemoryHttpOutbox, MessagingService } from '@objectstack/service-messaging';
import { createHonoApp } from '@objectstack/hono';
import type { IHttpServer, IWebhookService } from '@objectstack/spec/contracts';

const PREFIX = '/api/v1';
const PATH = `${PREFIX}/webhooks/test`;
const SUBSCRIPTION = 'wh_live';
const OTHER_ORG_SUBSCRIPTION = 'wh_other';
const ORG_A = 'org_a';
const ORG_B = 'org_b';
const silentLogger = { info() {}, warn() {}, error() {}, debug() {} } as any;

/**
 * Stands in for the plugin's declared dependency
 * (`dependencies = ['com.objectstack.service.messaging']`) and registers what
 * it resolves: the real messaging service over a real outbox, an engine
 * holding the subscriptions, and an `auth` service whose sessions are keyed by
 * the request's `Authorization` header (`Bearer <user>@<org>`).
 */
class FixturePlugin implements Plugin {
    name = 'com.objectstack.service.messaging';
    type = 'standard' as const;
    version = '1.0.0';
    readonly outbox = new MemoryHttpOutbox();
    readonly messaging = new MessagingService({ logger: silentLogger });

    constructor(private readonly guardable: boolean) {
        this.messaging.setHttpOutbox(this.outbox);
    }

    init(ctx: PluginContext): void {
        const subscriptions = new Map<string, Record<string, unknown>>([
            [SUBSCRIPTION, { id: SUBSCRIPTION, name: 'orders_hook', active: true, url: 'https://receiver.example/hook', method: 'post', organization_id: ORG_A }],
            [OTHER_ORG_SUBSCRIPTION, { id: OTHER_ORG_SUBSCRIPTION, name: 'other_hook', active: true, url: 'https://receiver.example/b', method: 'post', organization_id: ORG_B }],
        ]);
        const outbox = this.outbox;
        ctx.registerService('manifest', { register: () => {}, list: () => [] });
        // [ADR-0093 D8.1, as amended] A person's data access requires a
        // current membership in the organization, under every posture: the
        // signed-in caller holds one in the organization its session names.
        const memberships: ReadonlyArray<Record<string, string>> = [{ id: 'mem_u_1', user_id: 'u_1', organization_id: ORG_A, role: 'member' }];
        ctx.registerService('objectql', {
            registry: { listItems: () => [], getObject: () => undefined },
            async find(object: string, query?: any) {
                if (object !== 'sys_member') return [];
                const rows = memberships.filter((row) => Object.entries(query?.where ?? {}).every(([k, v]) => {
                    // Scalar equality only: a combinator is refused, never read as a field name.
                    if (k.startsWith('$')) throw new Error(`membership double: ${k} is not implemented`);
                    return row[k] === v;
                }));
                return typeof query?.limit === 'number' ? rows.slice(0, query.limit) : rows;
            },
            async findOne(object: string, opts?: any) {
                assertEngineFindOnePredicate(object, opts);
                // The test send reads its delivery back: answered as the dispatcher attempted it.
                if (object === 'sys_http_delivery') {
                    const row = (await outbox.list()).find((r) => r.id === opts?.where?.id);
                    return row ? { id: row.id, status: 'success', attempts: 1, response_code: 204 } : null;
                }
                // The engine's organization wall, as the send asks for it (`tenantId`).
                const row = subscriptions.get(opts?.where?.id);
                return row && (opts?.tenantId === undefined || row.organization_id === opts.tenantId) ? row : null;
            },
            registerHook() { /* provenance stamp + headers gate + cleartext gate */ },
            unregisterHooksByPackage() { return 0; },
        });
        const messaging = this.messaging;
        ctx.registerService('messaging', this.guardable
            ? messaging
            // A messaging surface with no `registerRedeliverGuard`: the plugin
            // then installs no veto and, by its own rule, registers no slot.
            : {
                enqueueHttp: (input: any) => messaging.enqueueHttp(input),
                isHttpDeliveryReady: () => messaging.isHttpDeliveryReady(),
                redeliverHttp: (id: string, o: any) => messaging.redeliverHttp(id, o),
            });
        // The doors' entitlement gate asks whether the caller may
        // administer webhooks (update sys_webhook); every caller here may.
        ctx.registerService('security', {
            async explain(request: { object: string; operation: string }) {
                return { allowed: request.object === 'sys_webhook' && request.operation === 'update', layers: [] };
            },
        });
        ctx.registerService('auth', {
            api: {
                async getSession(input: { headers: Headers }) {
                    const match = /^Bearer (\w+)@(\w+)$/.exec(input.headers.get('authorization') ?? '');
                    if (!match) return null;
                    return { user: { id: match[1] }, session: { userId: match[1], activeOrganizationId: match[2] } };
                },
            },
        });
    }
}

const liveKernels: LiteKernel[] = [];
afterEach(async () => {
    vi.restoreAllMocks();
    while (liveKernels.length) {
        const kernel = liveKernels.pop();
        await Promise.race([kernel?.shutdown(), new Promise<void>((resolve) => setTimeout(resolve, 10_000))]);
    }
});

/**
 * One kernel. `selfHosted` gives it the real Hono server (and so a raw app the
 * plugin mounts its route on); without it the kernel has no `http.server`, the
 * hosted shape. `webhooks: false` composes no plugin-webhooks at all;
 * `guardable: false` composes it over a messaging service it cannot install its
 * veto on, so its own boot leaves the slot empty.
 */
async function bootKernel(opts: { selfHosted: boolean; webhooks?: boolean; guardable?: boolean }) {
    const kernel = new LiteKernel({ logger: { level: 'silent' } } as any);
    liveKernels.push(kernel);
    const fixture = new FixturePlugin(opts.guardable !== false);
    // CORS off at both doors, as on the suite's other parity pins: it is transport
    // policy each door configures on its own, and not what these pins compare.
    if (opts.selfHosted) kernel.use(new HonoServerPlugin({ port: 0, cors: false }));
    kernel.use(fixture);
    if (opts.webhooks !== false) kernel.use(new WebhookOutboxPlugin());
    await kernel.bootstrap();

    const sent = async () => (await fixture.outbox.list()).map((row) => ({ label: row.label, refId: row.refId, organizationId: row.organizationId }));
    const statusOf = async (id: string) => (await fixture.outbox.list()).find((row) => row.id === id)?.status;
    const slot = (): IWebhookService | undefined => {
        try { return kernel.getService<IWebhookService>('webhooks') ?? undefined; } catch { return undefined; }
    };
    return { kernel, sent, statusOf, slot };
}

/** The self-hosted door: the plugin's own raw-app mount, over a real socket. */
async function selfHostedDoor() {
    const booted = await bootKernel({ selfHosted: true });
    const server = booted.kernel.getService<IHttpServer>('http.server');
    const base = `http://127.0.0.1:${server.getPort!()}`;
    return { ...booted, server, send: (init: RequestInit, path = PATH) => fetch(`${base}${path}`, init) };
}

/** The hosted door: `createHonoApp` over a kernel with no `http.server`. */
async function hostedDoor(opts: { webhooks?: boolean; guardable?: boolean } = {}) {
    const booted = await bootKernel({ selfHosted: false, ...opts });
    let server: unknown;
    try { server = booted.kernel.getService<unknown>('http.server'); } catch { server = undefined; }
    expect(server, 'the hosted shape owns no socket').toBeUndefined();
    const app = createHonoApp({ kernel: booted.kernel as any, prefix: PREFIX, cors: false });
    return { ...booted, send: (init: RequestInit, path = PATH) => app.request(`http://tenant.example${path}`, init) };
}

/** Both doors echo the caller's request id, so a comparison of their headers sends one. */
const REQUEST_ID = { 'x-request-id': 'conformance' };

/** A test-send `POST`. `auth` is `user@org`; a string body is sent as it is. */
const testSend = (body: unknown, auth: string | null = `u_1@${ORG_A}`): RequestInit => ({
    method: 'POST',
    headers: {
        'Content-Type': 'application/json',
        ...REQUEST_ID,
        ...(auth ? { Authorization: `Bearer ${auth}` } : {}),
    },
    body: typeof body === 'string' ? body : JSON.stringify(body),
});

/**
 * Headers a transport adds or drops on its own, independent of the route.
 * `content-encoding` is one: `fetch` hands back the decoded body, and only the
 * self-hosted server compresses (#32155).
 */
const TRANSPORT_HEADERS = new Set(['date', 'connection', 'keep-alive', 'content-length', 'transfer-encoding', 'content-encoding']);
async function snapshot(res: Response) {
    return {
        status: res.status,
        headers: [...res.headers.entries()].filter(([k]) => !TRANSPORT_HEADERS.has(k)),
        body: await res.text(),
    };
}

/**
 * A snapshot as compared ACROSS the two doors: the `accept-encoding` member of
 * `Vary` is dropped, because only the self-hosted server negotiates an encoding
 * (#32155). Every other `Vary` member is still compared, and a same-door
 * comparison uses the snapshot as it is.
 */
function acrossDoors<T extends { headers: [string, string][] }>(s: T): T {
    const headers: [string, string][] = [];
    for (const [k, v] of s.headers) {
        if (k !== 'vary') { headers.push([k, v]); continue; }
        const kept = v.split(',').map((m) => m.trim()).filter((m) => m && m.toLowerCase() !== 'accept-encoding');
        if (kept.length > 0) headers.push([k, kept.join(', ')]);
    }
    return { ...s, headers };
}

describe('[#40711] the hosted door reaches the real handleTest through createHonoApp', () => {
    it('an authenticated POST enqueues one webhook.test delivery in the caller\'s organization', async () => {
        const door = await hostedDoor();
        const res = await door.send(testSend({ webhookId: SUBSCRIPTION }));
        const answer = await snapshot(res);
        expect(answer.status, answer.body).toBe(200);
        expect(JSON.parse(answer.body)).toMatchObject({ success: true, data: { outcome: 'delivered', responseCode: 204 } });
        expect(await door.sent()).toEqual([{ label: 'webhook.test', refId: SUBSCRIPTION, organizationId: ORG_A }]);
    });

    it('the self-hosted mount sends the same test', async () => {
        const door = await selfHostedDoor();
        const answer = await snapshot(await door.send(testSend({ webhookId: SUBSCRIPTION })));
        expect(answer.status, answer.body).toBe(200);
        expect(await door.sent()).toEqual([{ label: 'webhook.test', refId: SUBSCRIPTION, organizationId: ORG_A }]);
    });
});

describe('[#40711] every refusal answers the same bytes at both doors, and enqueues nothing', () => {
    const CASES: Array<[string, RequestInit, number, string]> = [
        ['anonymous', testSend({ webhookId: SUBSCRIPTION }, null), 401, 'UNAUTHENTICATED'],
        ['a body that is not JSON', testSend('{webhookId:'), 400, 'INVALID_REQUEST'],
        ['no webhookId', testSend({}), 400, 'MISSING_REQUIRED_FIELD'],
        ['an unknown webhook', testSend({ webhookId: 'wh_nope' }), 404, 'RESOURCE_NOT_FOUND'],
        ['another organization\'s webhook', testSend({ webhookId: OTHER_ORG_SUBSCRIPTION }), 404, 'RESOURCE_NOT_FOUND'],
    ];
    it('status, code, headers and body bytes are equal', async () => {
        const hosted = await hostedDoor();
        const selfHosted = await selfHostedDoor();
        for (const [label, init, status, code] of CASES) {
            const a = acrossDoors(await snapshot(await hosted.send(init)));
            const b = acrossDoors(await snapshot(await selfHosted.send(init)));
            expect(a.status, label).toBe(status);
            expect(JSON.parse(a.body)?.error?.code, label).toBe(code);
            expect(a, label).toEqual(b);
        }
        expect(await hosted.sent()).toEqual([]);
        expect(await selfHosted.sent()).toEqual([]);
    });
});

describe('[#40711] method and absence at the hosted door', () => {
    it('a non-POST is the dispatcher\'s ordinary miss, and nothing is sent', async () => {
        const door = await hostedDoor();
        for (const method of ['GET', 'PUT', 'DELETE']) {
            const answer = await snapshot(await door.send({ method, headers: { Authorization: `Bearer u_1@${ORG_A}` } }));
            expect(answer.status, method).toBe(404);
            expect(JSON.parse(answer.body)?.error?.code, method).toBe('ROUTE_NOT_FOUND');
        }
        expect(await door.sent()).toEqual([]);
    });

    it('no plugin-webhooks on the kernel: 501 NOT_IMPLEMENTED, never ROUTE_NOT_FOUND', async () => {
        const door = await hostedDoor({ webhooks: false });
        const answer = await snapshot(await door.send(testSend({ webhookId: SUBSCRIPTION })));
        expect(answer.status).toBe(501);
        expect(JSON.parse(answer.body)?.error?.code).toBe('NOT_IMPLEMENTED');
    });
});
