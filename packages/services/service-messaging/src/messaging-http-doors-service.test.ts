// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [cloud#5490] A kernel with no `http-server` of its own (a hosted environment
 * kernel: the host worker owns the socket) still hands its messaging doors to
 * the host, through `MESSAGING_HTTP_DOORS_SERVICE`. Before this, the plugin
 * warned once and mounted nothing, so on every hosted environment Account ›
 * Notification Settings had nothing to read.
 *
 * Pinned here: the service is registered at `init`, whether or not an HTTP
 * server exists, and `mount(http)` registers exactly the routes the messaging
 * route ledger records. A kernel that HAS its own `http-server` (a
 * self-hosted server, `os dev`) still gets the same routes mounted on it at
 * `kernel:ready`, as before.
 */

import { describe, it, expect, vi } from 'vitest';
import type { IHttpServer } from '@objectstack/spec/contracts';
import { MessagingServicePlugin, MESSAGING_HTTP_DOORS_SERVICE, type MessagingHttpDoors } from './messaging-service-plugin.js';
import { MESSAGING_ROUTE_LEDGER } from './messaging-route-ledger.js';
import { createMemoryI18n } from '@objectstack/core';
import { assertEngineFindOnePredicate } from '@objectstack/metadata-core';
import { PREFERENCE_OPTIONS_ROUTE } from './preference-options-routes.js';
import { NOTIFICATION_TEMPLATE_PREVIEW_ROUTE } from './notification-template-preview-routes.js';
import type { MessagingService } from './messaging-service.js';

function kernelWithoutHttpServer(http?: IHttpServer) {
    const services = new Map<string, unknown>();
    if (http) services.set('http-server', http);
    services.set('manifest', { register: () => {} });
    const hooks = new Map<string, Array<() => Promise<void> | void>>();
    const warnings: string[] = [];
    const ctx = {
        logger: {
            info: () => {},
            warn: (m: string) => { warnings.push(String(m)); },
            error: () => {},
            debug: () => {},
            child: () => ctx.logger,
        },
        registerService(name: string, svc: unknown) { services.set(name, svc); },
        getService<T>(name: string): T {
            if (!services.has(name)) throw new Error(`service '${name}' not found`);
            return services.get(name) as T;
        },
        hook(event: string, fn: () => Promise<void> | void) {
            const list = hooks.get(event) ?? [];
            list.push(fn);
            hooks.set(event, list);
        },
    } as any;
    return { ctx, services, hooks, warnings };
}

function collector(): IHttpServer & { keys: Set<string> } {
    const keys = new Set<string>();
    const add = (verb: string) => vi.fn((path: string) => { keys.add(`${verb} ${path}`); });
    return {
        keys,
        get: add('GET'),
        post: add('POST'),
        put: add('PUT'),
        delete: add('DELETE'),
        patch: add('PATCH'),
        use: vi.fn(),
        listen: vi.fn().mockResolvedValue(undefined),
    } as any;
}

describe('MESSAGING_HTTP_DOORS_SERVICE (cloud#5490)', () => {
    it('is registered at init on a kernel with no http-server', async () => {
        const { ctx, services } = kernelWithoutHttpServer();
        await new MessagingServicePlugin().init(ctx);
        const doors = services.get(MESSAGING_HTTP_DOORS_SERVICE) as MessagingHttpDoors | undefined;
        expect(typeof doors?.mount).toBe('function');
    });

    it('mounts every ledgered messaging door on the host-supplied server', async () => {
        const { ctx, services } = kernelWithoutHttpServer();
        await new MessagingServicePlugin().init(ctx);
        const http = collector();
        (services.get(MESSAGING_HTTP_DOORS_SERVICE) as MessagingHttpDoors).mount(http);
        expect([...http.keys].sort()).toEqual(MESSAGING_ROUTE_LEDGER.map((e) => e.route).sort());
        expect(http.keys.has('GET /api/v1/messaging/me/preferences')).toBe(true);
    });

    it('still mounts nothing on its own kernel at kernel:ready, and names the service in the warning', async () => {
        const { ctx, hooks, warnings } = kernelWithoutHttpServer();
        await new MessagingServicePlugin({ reliableDelivery: false }).init(ctx);
        // Only the door mount reads `http-server`; the other kernel:ready
        // hooks are not this test's subject and tolerate the bare kernel.
        for (const fn of hooks.get('kernel:ready') ?? []) {
            try { await fn(); } catch { /* not the subject */ }
        }
        expect(warnings.some((w) => w.includes('no HTTP server is registered') && w.includes(MESSAGING_HTTP_DOORS_SERVICE))).toBe(true);
    });

    it('a kernel with its own http-server still mounts the same doors on it at kernel:ready', async () => {
        const own = collector();
        const { ctx, hooks, warnings } = kernelWithoutHttpServer(own);
        await new MessagingServicePlugin({ reliableDelivery: false }).init(ctx);
        for (const fn of hooks.get('kernel:ready') ?? []) {
            try { await fn(); } catch { /* not the subject */ }
        }
        expect([...own.keys].sort()).toEqual(MESSAGING_ROUTE_LEDGER.map((e) => e.route).sort());
        expect(warnings.some((w) => w.includes('no HTTP server is registered'))).toBe(false);
    });
});

/**
 * A kernel whose `auth` service signs in `alice` (bearer `alice`, organization
 * `org_a`), whose engine answers her membership and empty reads, and whose
 * `settings` service answers the organization's reference localization as
 * zh-CN. Every context a door hands the engine's `findOne` is kept in
 * `contexts`.
 */
function aliceKernel() {
    const { ctx, services } = kernelWithoutHttpServer();
    const contexts: unknown[] = [];
    // The caller's session, its membership, and an empty stored-topic read.
    services.set('auth', {
        api: {
            getSession: async (input: { headers: Headers }) =>
                input.headers.get('authorization') === 'Bearer alice'
                    ? { user: { id: 'usr_alice', email: 'alice@example.test' }, session: { id: 'ses_alice', userId: 'usr_alice', activeOrganizationId: 'org_a' } }
                    : null,
        },
    });
    const engine = {
        find: async (object: string, q: any = {}) =>
            object === 'sys_member' && q?.where?.user_id === 'usr_alice'
                ? [{ id: 'mem_alice', user_id: 'usr_alice', organization_id: 'org_a', role: 'member' }]
                : [],
        findOne: async (object: string, q: any, options?: { context?: unknown }) => {
            assertEngineFindOnePredicate(object, q);
            contexts.push(options?.context);
            return null;
        },
        aggregate: async () => [],
    };
    services.set('objectql', engine);
    services.set('data', engine);
    services.set('settings', {
        get: vi.fn(async (namespace: string, key: string) =>
            (namespace === 'localization' && key === 'locale' ? { value: 'zh-CN' } : undefined)),
    });
    return { ctx, services, contexts };
}

describe("the plugin's wiring hands the settings service to the preference options door", () => {
    it('with no Accept-Language, the localization locale the settings service answers decides the topic texts', async () => {
        const { ctx, services } = aliceKernel();
        const i18n = createMemoryI18n();
        const texts = (label: string) => ({ messaging: { topics: { approval_approved: { label } } } });
        i18n.loadTranslations('en', texts('Request approved'));
        i18n.loadTranslations('zh-CN', texts('申请已批准'));
        services.set('i18n', i18n);

        await new MessagingServicePlugin().init(ctx);
        (services.get('messaging') as MessagingService).registerNotificationTopics([{
            topic: 'approval.approved',
            label: { key: 'messaging.topics.approval_approved.label', fallback: 'Request approved' },
            description: { fallback: 'An approval request was approved.' },
        }]);
        const handlers = new Map<string, (req: unknown, res: unknown) => Promise<void>>();
        const http = {
            ...collector(),
            get: vi.fn((path: string, handler: (req: unknown, res: unknown) => Promise<void>) => { handlers.set(path, handler); }),
        } as unknown as IHttpServer;
        (services.get(MESSAGING_HTTP_DOORS_SERVICE) as MessagingHttpDoors).mount(http);

        const answer: { status: number; body: any } = { status: 0, body: undefined };
        const res = {
            status: (code: number) => { answer.status = code; return res; },
            json: (body: unknown) => { answer.body = body; },
            header: () => res,
            send: () => undefined,
        };
        await handlers.get(PREFERENCE_OPTIONS_ROUTE)!(
            { params: {}, query: {}, headers: { authorization: 'Bearer alice' }, method: 'GET', path: PREFERENCE_OPTIONS_ROUTE },
            res,
        );
        expect(answer.status, JSON.stringify(answer.body)).toBe(200);
        const approved = (answer.body.data.topics as Array<{ value: string; label?: string }>)
            .find((t) => t.value === 'approval.approved');
        expect(approved).toMatchObject({ label: '申请已批准' });
    });

    it("CONTROL: every other door withholds the caller's language — the template preview door, sent Accept-Language: zh-CN, reads under a context with no locale", async () => {
        const { ctx, services, contexts } = aliceKernel();
        await new MessagingServicePlugin().init(ctx);
        const handlers = new Map<string, (req: unknown, res: unknown) => Promise<void>>();
        const http = {
            ...collector(),
            post: vi.fn((path: string, handler: (req: unknown, res: unknown) => Promise<void>) => { handlers.set(path, handler); }),
        } as unknown as IHttpServer;
        (services.get(MESSAGING_HTTP_DOORS_SERVICE) as MessagingHttpDoors).mount(http);

        const answer: { status: number; body: any } = { status: 0, body: undefined };
        const res = {
            status: (code: number) => { answer.status = code; return res; },
            json: (body: unknown) => { answer.body = body; },
            header: () => res,
            send: () => undefined,
        };
        await handlers.get(NOTIFICATION_TEMPLATE_PREVIEW_ROUTE)!(
            {
                params: { id: 'tpl_1' },
                query: {},
                body: {},
                headers: { authorization: 'Bearer alice', 'accept-language': 'zh-CN,zh;q=0.9' },
                method: 'POST',
                path: NOTIFICATION_TEMPLATE_PREVIEW_ROUTE,
            },
            res,
        );
        // The row was read as alice, and her context carries no language:
        // neither the request's header nor the organization's setting.
        expect(contexts, JSON.stringify(answer.body)).toHaveLength(1);
        expect(contexts[0]).toMatchObject({ userId: 'usr_alice' });
        expect((contexts[0] as { locale?: unknown }).locale).toBeUndefined();
    });
});
