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
