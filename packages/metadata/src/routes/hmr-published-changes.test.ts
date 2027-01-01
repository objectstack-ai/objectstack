// Copyright (c) 2027 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#48074 — the development stream says that published items changed
 * while the server runs, so that the open pages of the Console read again.
 *
 * Before, a page or an object published through the metadata protocol sent
 * nothing: a connected client got `ready` and then only heartbeats, because the
 * protocol writes past the `MetadataManager` whose watcher fed the stream.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// The plugin under test loads this on first use; paid here, at collection (`check:test-source-alias`).
import '@objectstack/metadata-fs';
import { MetadataPlugin } from '../plugin.js';
import type { MetadataManager } from '../metadata-manager.js';
import { broadcastPublishedChanges, registerMetadataHmrRoutes } from './hmr-routes.js';

const ROUTE = 'GET /api/v1/dev/metadata-events';

function fakeApp() {
    const handlers = new Map<string, (c: any) => Promise<Response>>();
    const on = (verb: string) => (path: string, handler: (c: any) => Promise<Response>) => {
        handlers.set(`${verb} ${path}`, handler);
    };
    return { handlers, get: on('GET'), post: on('POST') };
}

const fakeManager = () => ({ getRegisteredTypes: async () => ['object'] }) as unknown as MetadataManager;

/** One connection to the stream: every frame it has received, the heartbeats left out. */
async function connect(app: ReturnType<typeof fakeApp>) {
    const gone = new AbortController();
    const res = await app.handlers.get(ROUTE)!({ req: { raw: { signal: gone.signal } } });
    const reader = res.body!.getReader();
    const frames: Array<{ event: string; data: any }> = [];
    void (async () => {
        for (;;) {
            const { done, value } = await reader.read();
            if (done) return;
            const [, event, data] = /^event: (.*)\ndata: (.*)\n\n$/.exec(new TextDecoder().decode(value)) ?? [];
            if (event) frames.push({ event, data: JSON.parse(data) });
        }
    })();
    await vi.advanceTimersByTimeAsync(0);
    return { frames, close: () => gone.abort() };
}

/** The kernel's hook bus and the `protocol` service, as far as this listens to them. */
function fakeKernel({ protocol = true } = {}) {
    const hooks = new Map<string, Array<(...args: any[]) => unknown>>();
    const listeners = new Set<(evt: unknown) => void>();
    const ctx = {
        logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
        registerService: vi.fn(),
        hook: (name: string, handler: (...args: any[]) => unknown) => { hooks.set(name, [...(hooks.get(name) ?? []), handler]); },
        trigger: async (name: string, ...args: unknown[]) => { for (const h of hooks.get(name) ?? []) await h(...args); },
        getService: (name: string) => {
            if (name === 'protocol' && protocol) {
                return { onMetadataMutation: (l: (evt: unknown) => void) => { listeners.add(l); return () => listeners.delete(l); } };
            }
            throw new Error(`no service '${name}'`);
        },
    } as any;
    return { ctx, hooks, listeners, write: (evt: unknown) => listeners.forEach((l) => l(evt)) };
}

beforeEach(() => {
    vi.useFakeTimers();
    vi.stubEnv('NODE_ENV', 'development');
});
afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
});

describe('[#48074] the revision a client compares after it was away', () => {
    it('moves with every event, and the next connection starts from the last one', async () => {
        const app = fakeApp();
        const hub = registerMetadataHmrRoutes(app, fakeManager())!;
        const first = await connect(app);
        hub.broadcastReload('published');
        hub.broadcastReload('published');
        await vi.advanceTimersByTimeAsync(0);

        expect(first.frames.map((f) => f.event)).toEqual(['ready', 'reload', 'reload']);
        const [opened, one, two] = first.frames.map((f) => f.data.revision);
        expect(new Set([opened, one, two]).size).toBe(3);

        const second = await connect(app);
        expect(second.frames).toEqual([{ event: 'ready', data: expect.objectContaining({ revision: two }) }]);
    });

    it('is another one after a restart, when nothing else was announced', async () => {
        const before = fakeApp();
        registerMetadataHmrRoutes(before, fakeManager());
        const old = (await connect(before)).frames[0].data.revision;
        await vi.advanceTimersByTimeAsync(5);
        const after = fakeApp();
        registerMetadataHmrRoutes(after, fakeManager());

        expect((await connect(after)).frames[0].data.revision).not.toBe(old);
    });
});

describe('[#48074] broadcastPublishedChanges', () => {
    async function start(options?: { protocol?: boolean }) {
        const kernel = fakeKernel(options);
        const hub = { broadcastReload: vi.fn() };
        const stop = broadcastPublishedChanges(hub, kernel.ctx);
        await kernel.ctx.trigger('kernel:ready');
        return { ...kernel, hub, stop };
    }

    it('sends one event for a burst, after its last change, and names no item', async () => {
        const { write, ctx, hub } = await start();
        write({ type: 'object', name: 'leave_request', state: 'active' });
        await vi.advanceTimersByTimeAsync(100);
        write({ type: 'view', name: 'leave_request.default', state: 'deleted' });
        await ctx.trigger('metadata:reloaded', { changed: ['view/leave_request.default'] });
        await vi.advanceTimersByTimeAsync(149);
        expect(hub.broadcastReload).not.toHaveBeenCalled();
        await vi.advanceTimersByTimeAsync(1);
        expect(hub.broadcastReload.mock.calls).toEqual([['published']]);

        write({ type: 'object', name: 'leave_request', state: 'active' });
        await vi.advanceTimersByTimeAsync(1000);
        expect(hub.broadcastReload).toHaveBeenCalledTimes(2);
    });

    it('sends nothing for a draft', async () => {
        const { write, hub } = await start();
        write({ type: 'object', name: 'leave_request', state: 'draft' });
        await vi.advanceTimersByTimeAsync(1000);
        expect(hub.broadcastReload).not.toHaveBeenCalled();
    });

    it('leaves the artifact reload to its own broadcast', async () => {
        const { ctx, hub } = await start();
        await ctx.trigger('metadata:reloaded', { changed: ['dist/objectstack.json'], metadata: undefined });
        await vi.advanceTimersByTimeAsync(1000);
        expect(hub.broadcastReload).not.toHaveBeenCalled();
    });

    it('follows whole packages where there is no metadata store', async () => {
        const { ctx, hub } = await start({ protocol: false });
        await ctx.trigger('metadata:reloaded', { changed: ['app/com.acme.leave'] });
        await vi.advanceTimersByTimeAsync(1000);
        expect(hub.broadcastReload).toHaveBeenCalledTimes(1);
    });

    it('is silent once stopped, an announcement on its way included', async () => {
        const { write, listeners, ctx, hub, stop } = await start();
        write({ type: 'object', name: 'leave_request', state: 'active' });
        stop();
        expect(listeners.size).toBe(0);
        await ctx.trigger('metadata:reloaded', { changed: ['app/com.acme.leave'] });
        await vi.advanceTimersByTimeAsync(1000);
        expect(hub.broadcastReload).not.toHaveBeenCalled();
    });
});

describe('[#48074] MetadataPlugin — a published item reaches the connected pages', () => {
    async function boot(nodeEnv: string) {
        vi.stubEnv('NODE_ENV', nodeEnv);
        const app = fakeApp();
        const kernel = fakeKernel();
        const other = kernel.ctx.getService;
        kernel.ctx.getService = (name: string) => (name === 'http.server' ? { getRawApp: () => app } : other(name));
        const plugin = new MetadataPlugin({ watch: false, config: { bootstrap: 'lazy' } });
        await plugin.start(kernel.ctx);
        await kernel.ctx.trigger('kernel:ready');
        return { app, plugin, ...kernel };
    }

    it('on a development server, until it is torn down', async () => {
        const { app, plugin, write, listeners } = await boot('development');
        const { frames } = await connect(app);
        write({ type: 'page', name: 'leave_home', state: 'active' });
        await vi.advanceTimersByTimeAsync(1000);
        expect(frames.map((f) => [f.event, f.data.reason])).toEqual([['ready', undefined], ['reload', 'published']]);

        await plugin.destroy();
        expect(listeners.size).toBe(0);
    });

    it('on a production server nothing listens', async () => {
        const { app, listeners, hooks } = await boot('production');
        expect(app.handlers.size).toBe(0);
        expect(listeners.size).toBe(0);
        expect(hooks.has('metadata:reloaded')).toBe(false);
    });
});
