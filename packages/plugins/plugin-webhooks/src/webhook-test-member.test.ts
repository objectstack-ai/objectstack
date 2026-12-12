// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#40711] `IWebhookService.handleTest`: the webhook test-send door
 * (`POST /api/v1/webhooks/test`) on the plugin's REAL boot — the `webhooks`
 * slot's member on a kernel with no raw app, and the raw-app mount where one
 * exists — with the real `MessagingService` over a real `MemoryHttpOutbox`.
 *
 * The send itself (outbox, egress guard, signing, the delivery row) is driven
 * on a real engine and dispatcher in `webhook-test-send.test.ts`. This file
 * pins the DOOR: who is admitted (the redeliver door's rule, shared code),
 * every refusal with its code and status, that a refusal enqueues nothing, and
 * that the member and the mount answer the same bytes.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { Hono } from 'hono';
import { LiteKernel } from '@objectstack/core';
import type { Plugin, PluginContext } from '@objectstack/core';
import type { IWebhookService } from '@objectstack/spec/contracts';
import { assertEngineFindOnePredicate } from '@objectstack/metadata-core';
import { MemoryHttpOutbox, MessagingService } from '@objectstack/service-messaging';
import { WebhookOutboxPlugin } from './webhook-outbox-plugin.js';
import { WEBHOOK_TEST_INTERNAL_ERROR_MESSAGE } from './webhook-test-send.js';
import { webhookAdministrationSecurity } from './redeliver-entitlement.testkit.js';

const PATH = '/api/v1/webhooks/test';
const ORIGIN = 'http://webhooks.test';
const ORG_A = 'org_a';
const ORG_B = 'org_b';
const silentLogger = { info() {}, warn() {}, error() {}, debug() {} } as any;
const MEMBERSHIPS: ReadonlyArray<Record<string, string>> = [
    { id: 'mem_u_1', user_id: 'u_1', organization_id: ORG_A, role: 'member' },
    { id: 'mem_u_2', user_id: 'u_2', organization_id: ORG_A, role: 'member' },
];

const WEBHOOKS: Record<string, Record<string, unknown>> = {
    wh_a: { id: 'wh_a', name: 'orders_hook', url: 'https://receiver.example/hook', method: 'post', organization_id: ORG_A, object_name: 'order' },
    wh_b: { id: 'wh_b', name: 'other_org_hook', url: 'https://receiver.example/b', method: 'post', organization_id: ORG_B },
    wh_get: { id: 'wh_get', name: 'get_hook', url: 'https://receiver.example/g', method: 'get', organization_id: ORG_A },
};

/** A webhook id whose read throws an error carrying {@link LEAK_MARKER}. */
const THROWING_WEBHOOK = 'wh_throws';
const LEAK_MARKER = 'leak-marker-4f1c9b';

/**
 * The slice of ObjectQL the boot and the send touch. `findOne` honours the
 * tenant the send passes, as the engine's organization wall does; a delivery
 * row is read from the outbox, as the dispatcher had already answered it.
 */
function fakeEngine(outbox: MemoryHttpOutbox) {
    return {
        registry: { listItems: () => [], getObject: () => undefined },
        async find(object: string, query?: any) {
            if (object !== 'sys_member') return [];
            const rows = MEMBERSHIPS.filter((row) => Object.entries(query?.where ?? {}).every(([k, v]) => {
                // Scalar equality only: a combinator is refused, never read as a field name.
                if (k.startsWith('$')) throw new Error(`membership double: ${k} is not implemented`);
                return row[k] === v;
            }));
            return typeof query?.limit === 'number' ? rows.slice(0, query.limit) : rows;
        },
        async findOne(object: string, opts?: any) {
            assertEngineFindOnePredicate(object, opts);
            const id = opts?.where?.id;
            if (object === 'sys_http_delivery') {
                const row = (await outbox.list()).find((r) => r.id === id);
                return row ? { id: row.id, status: 'success', attempts: 1, response_code: 204, organization_id: row.organizationId } : null;
            }
            if (id === THROWING_WEBHOOK) throw new Error(`driver failure: insert ... values ('Authorization: Bearer ${LEAK_MARKER}')`);
            const row = WEBHOOKS[id];
            if (!row || (opts?.tenantId !== undefined && row.organization_id !== opts.tenantId)) return null;
            return { ...row };
        },
        registerHook() {},
        unregisterHooksByPackage() { return 0; },
        async resolveSecretField() { return null; },
    };
}

class FixturePlugin implements Plugin {
    name = 'com.objectstack.service.messaging';
    type = 'standard' as const;
    version = '1.0.0';
    readonly outbox = new MemoryHttpOutbox();
    readonly messaging = new MessagingService({ logger: silentLogger });
    readonly app = new Hono();

    constructor(private readonly options: { server?: boolean; outbox?: boolean; administrators?: (u: unknown) => boolean }) {
        if (options.outbox !== false) this.messaging.setHttpOutbox(this.outbox);
    }

    init(ctx: PluginContext): void {
        ctx.registerService('manifest', { register: () => {}, list: () => [] });
        ctx.registerService('objectql', fakeEngine(this.outbox));
        ctx.registerService('messaging', this.messaging);
        ctx.registerService('security', webhookAdministrationSecurity(this.options.administrators));
        ctx.registerService('auth', {
            api: {
                async getSession(input: { headers: Headers }) {
                    const match = /^Bearer (\w+)@(\w+)$/.exec(input.headers.get('authorization') ?? '');
                    if (!match) return null;
                    return { user: { id: match[1] }, session: { userId: match[1], activeOrganizationId: match[2] } };
                },
            },
        });
        if (this.options.server) ctx.registerService('http.server', { getRawApp: () => this.app });
    }
}

const openKernels: LiteKernel[] = [];
afterEach(async () => {
    while (openKernels.length) {
        try { await openKernels.pop()?.shutdown(); } catch { /* already stopped */ }
    }
    vi.restoreAllMocks();
});

async function boot(options: { server?: boolean; outbox?: boolean; administrators?: (u: unknown) => boolean } = {}) {
    const fixture = new FixturePlugin(options);
    const kernel = new LiteKernel({ logger: { level: 'silent' } as any });
    openKernels.push(kernel);
    kernel.use(fixture);
    kernel.use(new WebhookOutboxPlugin());
    await kernel.bootstrap();
    const slot = (): IWebhookService | undefined => {
        try { return kernel.getService<IWebhookService>('webhooks'); } catch { return undefined; }
    };
    const member = (request: Request): Promise<Response> => {
        const svc = slot();
        if (typeof svc?.handleTest !== 'function') throw new Error('the webhooks slot holds no handleTest');
        return svc.handleTest(request);
    };
    return { fixture, slot, member };
}

const test = (body: unknown, auth: string | null = `u_1@${ORG_A}`) => new Request(`${ORIGIN}${PATH}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(auth ? { Authorization: `Bearer ${auth}` } : {}) },
    body: typeof body === 'string' ? body : JSON.stringify(body),
});

async function snapshot(res: Response) {
    return { status: res.status, headers: [...res.headers.entries()], body: new TextDecoder().decode(await res.arrayBuffer()) };
}

describe('[#40711] handleTest — the test-send door from a Request', () => {
    it('the started kernel holds handleTest beside handleRedeliver in its webhooks slot', async () => {
        const { slot } = await boot();
        expect(typeof slot()?.handleTest).toBe('function');
        expect(typeof slot()?.handleRedeliver).toBe('function');
    });

    it('answers every refusal with its code and status, and a refusal enqueues nothing', async () => {
        const { member, fixture } = await boot({ administrators: (u) => u === 'u_1' });
        const cases: Array<[string, Request, number, string]> = [
            ['no signed-in user', test({ webhookId: 'wh_a' }, null), 401, 'UNAUTHENTICATED'],
            ['a signed-in caller who may not administer webhooks', test({ webhookId: 'wh_a' }, `u_2@${ORG_A}`), 403, 'PERMISSION_DENIED'],
            ['a body that is not JSON', test('{webhookId:'), 400, 'INVALID_REQUEST'],
            ['no webhookId', test({}), 400, 'MISSING_REQUIRED_FIELD'],
            ['a webhookId that is not a string', test({ webhookId: 7 }), 400, 'MISSING_REQUIRED_FIELD'],
            ['a blank webhookId', test({ webhookId: '  ' }), 400, 'MISSING_REQUIRED_FIELD'],
            ['an unknown webhook', test({ webhookId: 'wh_nope' }), 404, 'RESOURCE_NOT_FOUND'],
            ['another organization\'s webhook', test({ webhookId: 'wh_b' }), 404, 'RESOURCE_NOT_FOUND'],
            ['a webhook stored with GET', test({ webhookId: 'wh_get' }), 409, 'RESOURCE_CONFLICT'],
        ];
        for (const [label, request, status, code] of cases) {
            const answer = await snapshot(await member(request));
            expect(answer.status, label).toBe(status);
            const body = JSON.parse(answer.body);
            expect(body, label).toMatchObject({ success: false, error: { code } });
            expect(typeof body.error.message, label).toBe('string');
        }
        expect(await fixture.outbox.list()).toEqual([]);
    });

    it('the refusals name the test, not a redelivery', async () => {
        const { member } = await boot({ administrators: (u) => u === 'u_1' });
        const anonymous = JSON.parse((await snapshot(await member(test({ webhookId: 'wh_a' }, null)))).body);
        expect(anonymous.error.message).toBe('Sign in to send a webhook test.');
        const denied = JSON.parse((await snapshot(await member(test({ webhookId: 'wh_a' }, `u_2@${ORG_A}`)))).body);
        expect(denied.error.message).toMatch(/^Sending a webhook test requires permission to administer webhooks/);
    });

    it('sends: 200 with the delivery\'s outcome, one webhook.test delivery in the caller\'s organization', async () => {
        const { member, fixture } = await boot();
        const answer = await snapshot(await member(test({ webhookId: ' wh_a ' })));
        expect(answer.status).toBe(200);
        const rows = await fixture.outbox.list();
        expect(rows).toHaveLength(1);
        expect(rows[0]).toMatchObject({ source: 'webhook', refId: 'wh_a', label: 'webhook.test', organizationId: ORG_A, method: 'POST' });
        expect(JSON.parse(answer.body)).toEqual({
            success: true,
            data: { id: rows[0]!.id, status: 'success', attempts: 1, responseCode: 204, error: null, outcome: 'delivered' },
        });
    });

    it('a failure that reached no answer: 500 INTERNAL_ERROR with the fixed message, never the thrown text', async () => {
        const { member, fixture } = await boot({ server: true });
        for (const via of [member, (r: Request) => fixture.app.request(r) as Promise<Response>]) {
            const answer = await snapshot(await via(test({ webhookId: THROWING_WEBHOOK })));
            expect(answer.status).toBe(500);
            expect(JSON.parse(answer.body)).toEqual({
                success: false,
                error: { code: 'INTERNAL_ERROR', message: WEBHOOK_TEST_INTERNAL_ERROR_MESSAGE },
            });
            expect(answer.body).not.toContain(LEAK_MARKER);
        }
        // Control: the marker IS in what the engine threw, so its absence above is the rule, not the fixture.
        await expect(fakeEngine(fixture.outbox).findOne('sys_webhook', { where: { id: THROWING_WEBHOOK } })).rejects.toThrow(LEAK_MARKER);
    });

    it('a server with no delivery queue: 503 SERVICE_UNAVAILABLE', async () => {
        const { member } = await boot({ outbox: false });
        const answer = await snapshot(await member(test({ webhookId: 'wh_a' })));
        expect(answer.status).toBe(503);
        expect(JSON.parse(answer.body)).toMatchObject({ success: false, error: { code: 'SERVICE_UNAVAILABLE' } });
    });
});

describe('[#40711] the self-hosted mount and the member are one door', () => {
    it('POST /api/v1/webhooks/test is mounted once on a raw app, beside redeliver', async () => {
        const { fixture } = await boot({ server: true });
        expect(fixture.app.routes.filter((r) => r.path === PATH).map((r) => r.method)).toEqual(['POST']);
        expect(fixture.app.routes.filter((r) => r.path === '/api/v1/webhooks/redeliver').map((r) => r.method)).toEqual(['POST']);
    });

    it('for the same request the mount answers what the member answers: status, headers and bytes', async () => {
        const { fixture, member } = await boot({ server: true, administrators: (u) => u === 'u_1' });
        const requests = () => [
            test({ webhookId: 'wh_a' }, null),
            test({ webhookId: 'wh_a' }, `u_2@${ORG_A}`),
            test('{webhookId:'),
            test({}),
            test({ webhookId: 'wh_b' }),
            test({ webhookId: 'wh_get' }),
        ];
        const viaMember = await Promise.all(requests().map(async (r) => snapshot(await member(r))));
        const viaMount = await Promise.all(requests().map(async (r) => snapshot(await fixture.app.request(r))));
        expect(viaMount).toEqual(viaMember);
    });
});
