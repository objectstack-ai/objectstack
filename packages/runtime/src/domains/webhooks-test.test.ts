// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#40711] The `/webhooks/test` dispatcher domain — the webhook test-send door
 * for a kernel with no raw app, beside `/webhooks/redeliver` on the same
 * `webhooks` slot.
 *
 * Driven through the REAL `HttpDispatcher.dispatch()` on a kernel that
 * registers no `http.server`, with a stub `handleTest` member that reads its
 * `webhookId` with `request.json()`, as the real one does. The domain shares
 * its forwarding with redeliver (`domains/webhooks.ts`), so this file pins what
 * makes the second route its own: the exact claim, the member it reaches (and
 * never the redeliver one), its own `501` sentences, and the same two preamble
 * gates. The shared forwarding's every other rule is pinned on the redeliver
 * route in `webhooks-redeliver.test.ts`.
 *
 * The wire half is
 * `packages/qa/http-conformance/src/hono-webhooks-test.conformance.test.ts`.
 */

import { describe, it, expect, vi } from 'vitest';
// Paid during collection (check:test-source-alias), as in webhooks-redeliver.test.ts.
import '@objectstack/metadata';
import { HttpDispatcher } from '../http-dispatcher.js';
import type { HttpProtocolContext, KernelResolver } from '../http-dispatcher.js';

const ORIGIN = 'http://tenant.example';
const TEST = '/webhooks/test';
const JSON_HEADERS = { 'Content-Type': 'application/json' };

/** A member shaped like `IWebhookService.handleTest`: it reads `webhookId` from the JSON body. */
function stubMember() {
    const ids: string[] = [];
    const seen: Request[] = [];
    const handleTest = vi.fn(async (request: Request): Promise<Response> => {
        seen.push(request);
        let body: any;
        try {
            body = await request.json();
        } catch {
            return new Response(JSON.stringify({ success: false, error: { code: 'INVALID_REQUEST', message: 'Request body must be JSON.' } }), { status: 400, headers: JSON_HEADERS });
        }
        ids.push(String(body?.webhookId));
        return new Response(JSON.stringify({ success: true, data: { id: 'del_t', status: 'success', outcome: 'delivered' } }), { status: 200, headers: JSON_HEADERS });
    });
    return { handleTest, ids, seen };
}

function kernelWith(services: Record<string, unknown>): any {
    return {
        getState: () => 'running',
        getService: (n: string) => services[n] ?? null,
        getServiceAsync: async (n: string) => services[n] ?? null,
        context: { getService: (n: string) => services[n] ?? null },
    };
}

function makeDispatcher(services: Record<string, unknown>) {
    const logger = { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() };
    const dispatcher = new HttpDispatcher(kernelWith(services), undefined, { enforceProjectMembership: false });
    (dispatcher as any).domainDeps.logger = logger;
    return { dispatcher, logger };
}

const ctx = (request: Request): HttpProtocolContext => ({ request });
const post = (body: unknown = { webhookId: 'wh_1' }, headers: Record<string, string> = {}) => new Request(`${ORIGIN}/api/v1${TEST}`, {
    method: 'POST',
    headers: { ...JSON_HEADERS, ...headers },
    body: JSON.stringify(body),
});
const envelope = (r: any) => ({ status: r.response?.status, code: r.response?.body?.error?.code });

describe('[#40711] /webhooks/test forwards to the webhooks slot\'s handleTest', () => {
    it('POST reaches handleTest with the transport\'s own request, and never handleRedeliver', async () => {
        const member = stubMember();
        const handleRedeliver = vi.fn();
        const { dispatcher } = makeDispatcher({ webhooks: { handleRedeliver, handleTest: member.handleTest } });
        const request = post({ webhookId: 'wh_42' });

        const result = await dispatcher.dispatch('POST', TEST, { webhookId: 'not-this-one' }, {}, ctx(request));

        expect(result.response, JSON.stringify(result.response?.body)).toBeUndefined();
        expect(member.seen[0]).toBe(request);
        expect(member.ids).toEqual(['wh_42']);
        expect(handleRedeliver).not.toHaveBeenCalled();
        const res = result.result as Response;
        expect(res.status).toBe(200);
        expect(await res.json()).toEqual({ success: true, data: { id: 'del_t', status: 'success', outcome: 'delivered' } });
    });

    it('…and the redeliver route still reaches handleRedeliver only', async () => {
        const member = stubMember();
        const handleRedeliver = vi.fn(async () => new Response('{}', { status: 200, headers: JSON_HEADERS }));
        const { dispatcher } = makeDispatcher({ webhooks: { handleRedeliver, handleTest: member.handleTest } });
        const request = new Request(`${ORIGIN}/api/v1/webhooks/redeliver`, { method: 'POST', headers: JSON_HEADERS, body: '{"deliveryId":"d"}' });
        await dispatcher.dispatch('POST', '/webhooks/redeliver', {}, {}, ctx(request));
        expect(handleRedeliver).toHaveBeenCalledTimes(1);
        expect(member.handleTest).not.toHaveBeenCalled();
    });

    it('claims exactly /webhooks/test for POST — no other method, no sub-path, no sibling', async () => {
        const member = stubMember();
        const { dispatcher } = makeDispatcher({ webhooks: { handleTest: member.handleTest } });
        const claimant = (path: string, method: string): string | undefined =>
            (dispatcher as any).domainRegistry.resolve(path, method)?.prefix;

        expect(claimant(TEST, 'POST')).toBe(TEST);
        for (const method of ['GET', 'HEAD', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']) expect(claimant(TEST, method), method).toBeUndefined();
        for (const path of ['/webhooks/test/x', '/webhooks/testx', '/webhooks/wh_1/test']) {
            expect(claimant(path, 'POST'), path).toBeUndefined();
        }
        for (const method of ['GET', 'PUT', 'DELETE']) {
            const result = await dispatcher.dispatch(method, TEST, undefined, {}, ctx(new Request(`${ORIGIN}/api/v1${TEST}`, { method })));
            expect(envelope(result), method).toEqual({ status: 404, code: 'ROUTE_NOT_FOUND' });
        }
        expect(member.handleTest).not.toHaveBeenCalled();
    });

    it('a member that throws: a sanitised 500, logged as a test-send fault', async () => {
        const boom = new Error('SQLITE_ERROR: no such table: sys_webhook');
        const { dispatcher, logger } = makeDispatcher({ webhooks: { handleTest: vi.fn().mockRejectedValue(boom) } });
        const result = await dispatcher.dispatch('POST', TEST, {}, {}, ctx(post()));
        expect(envelope(result)).toEqual({ status: 500, code: 'INTERNAL_ERROR' });
        expect(JSON.stringify(result.response?.body)).not.toContain('sys_webhook');
        expect(String(logger.error.mock.calls[0]![0])).toContain('test-send request');
        expect(logger.error.mock.calls[0]![1]).toBe(boom);
    });

    it('a body the transport already consumed: 500, logged naming this route, and the member is never asked', async () => {
        const member = stubMember();
        const { dispatcher, logger } = makeDispatcher({ webhooks: { handleTest: member.handleTest } });
        const request = post();
        await request.text();
        const result = await dispatcher.dispatch('POST', TEST, {}, {}, ctx(request));
        expect(envelope(result)).toEqual({ status: 500, code: 'INTERNAL_ERROR' });
        expect(member.handleTest).not.toHaveBeenCalled();
        expect(String(logger.error.mock.calls[0]![0])).toContain('before the /webhooks/test domain');
    });
});

describe('[#40711] absence is a typed 501 in the request\'s language, never ROUTE_NOT_FOUND', () => {
    const SENTENCES = {
        unregistered: {
            en: 'Webhook test sends are not available: no webhooks service is registered. @objectstack/plugin-webhooks registers it once its redelivery veto is installed, which needs the data engine and @objectstack/service-messaging; the boot log names the one that is missing.',
            'zh-CN': 'Webhook 测试发送不可用：未注册 webhooks 服务。@objectstack/plugin-webhooks 在安装其重新投递否决器后注册该服务，这需要数据引擎和 @objectstack/service-messaging；启动日志会指出缺少的是哪一个。',
        },
        memberMissing: {
            en: 'Webhook test sends are not available: the registered webhooks service does not implement handleTest.',
            'zh-CN': 'Webhook 测试发送不可用：已注册的 webhooks 服务未实现 handleTest。',
        },
    };

    for (const site of [
        { name: 'no webhooks slot on the kernel', services: {} as Record<string, unknown>, sentences: SENTENCES.unregistered },
        // A service from before #40711: redeliver only. The test door is absent, the redeliver door is not.
        { name: 'a webhooks service with handleRedeliver but no handleTest', services: { webhooks: { handleRedeliver: vi.fn() } }, sentences: SENTENCES.memberMissing },
    ]) {
        it(`${site.name}: 501 NOT_IMPLEMENTED with its own sentence, en and zh-CN`, async () => {
            for (const [locale, headers] of [['en', {}], ['zh-CN', { 'accept-language': 'zh-CN,zh;q=0.9' }]] as const) {
                const { dispatcher } = makeDispatcher(site.services);
                const result = await dispatcher.dispatch('POST', TEST, {}, {}, ctx(post(undefined, headers)));
                expect(envelope(result), locale).toEqual({ status: 501, code: 'NOT_IMPLEMENTED' });
                expect(result.response?.headers?.Vary, locale).toBe('Accept-Language');
                expect(result.response?.body?.error?.message, locale).toBe(site.sentences[locale]);
            }
        });
    }

    it('the slot is read per request: one registered after a 501 is reached by the next request', async () => {
        const services: Record<string, unknown> = {};
        const dispatcher = new HttpDispatcher(kernelWith(services), undefined, { enforceProjectMembership: false });
        expect(envelope(await dispatcher.dispatch('POST', TEST, {}, {}, ctx(post())))).toEqual({ status: 501, code: 'NOT_IMPLEMENTED' });
        const member = stubMember();
        services.webhooks = { handleTest: member.handleTest };
        const after = await dispatcher.dispatch('POST', TEST, {}, {}, ctx(post({ webhookId: 'wh_late' })));
        expect((after.result as Response).status).toBe(200);
        expect(member.ids).toEqual(['wh_late']);
    });
});

describe('[#40711] no preamble-gate exemption, as for /webhooks/redeliver', () => {
    const ENV = 'env-tenant-1';
    const USER = 'u-operator';

    function makeTenantHost(opts: { member?: boolean; authGate?: { code: string; message: string } } = {}) {
        const webhooks = stubMember();
        const find = vi.fn(async (object: string) => (object === 'sys_environment_member' && opts.member
            ? [{ environment_id: ENV, user_id: USER }]
            : []));
        const objectql = {
            find,
            getObjects: vi.fn().mockReturnValue({}),
            registry: {
                getObject: vi.fn((name: string) => (name === 'sys_environment_member' ? { name } : null)),
                getRegisteredTypes: vi.fn().mockReturnValue([]),
            },
        };
        let signedIn = true;
        const auth = {
            isAuthGateActive: () => opts.authGate !== undefined,
            getApi: async () => ({
                getSession: async () => (signedIn
                    ? {
                        user: { id: USER, ...(opts.authGate ? { authGate: opts.authGate } : {}) },
                        session: { userId: USER, activeOrganizationId: 'org-tenant' },
                    }
                    : null),
            }),
        };
        const tenant = kernelWith({ objectql, auth, webhooks: { handleTest: webhooks.handleTest } });
        const resolver: KernelResolver = {
            resolveKernel: async (c: HttpProtocolContext) => {
                c.environmentId = ENV;
                return tenant;
            },
        };
        const dispatcher = new HttpDispatcher(kernelWith({}), undefined, { kernelResolver: resolver, enforceProjectMembership: true });
        return { dispatcher, webhooks, signOut: () => { signedIn = false; } };
    }

    it('a signed-in non-member of the environment is refused 403 before the member runs, on both spellings', async () => {
        for (const path of [TEST, `/environments/${ENV}${TEST}`]) {
            const { dispatcher, webhooks } = makeTenantHost();
            const result = await dispatcher.dispatch('POST', path, {}, {}, ctx(post()));
            expect(envelope(result), path).toEqual({ status: 403, code: 'PROJECT_MEMBERSHIP_REQUIRED' });
            expect(webhooks.handleTest, path).not.toHaveBeenCalled();
        }
    });

    it('⭐ control: a member of the environment reaches the member', async () => {
        const { dispatcher, webhooks } = makeTenantHost({ member: true });
        const result = await dispatcher.dispatch('POST', TEST, {}, {}, ctx(post({ webhookId: 'wh_member' })));
        expect(result.response, JSON.stringify(result.response?.body)).toBeUndefined();
        expect(webhooks.ids).toEqual(['wh_member']);
    });

    it('an anonymous caller reaches the member, which judges it', async () => {
        const { dispatcher, webhooks, signOut } = makeTenantHost();
        signOut();
        const result = await dispatcher.dispatch('POST', TEST, {}, {}, ctx(post()));
        expect(result.response, JSON.stringify(result.response?.body)).toBeUndefined();
        expect(webhooks.handleTest).toHaveBeenCalledTimes(1);
    });

    it('a session that still owes an authentication step is stopped by the ADR-0069 gate', async () => {
        const { dispatcher, webhooks } = makeTenantHost({ member: true, authGate: { code: 'PASSWORD_EXPIRED', message: 'Your password has expired.' } });
        const result = await dispatcher.dispatch('POST', TEST, {}, {}, ctx(post()));
        expect(result.response?.status).toBe(403);
        expect(result.response?.body?.error?.details?.code ?? result.response?.body?.error?.code).toBe('PASSWORD_EXPIRED');
        expect(webhooks.handleTest).not.toHaveBeenCalled();
    });
});
