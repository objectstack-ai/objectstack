// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44414] A managed install that brings the second flow of a name answers
 * `flow-bare-address-ended` in `advisories`, and no other install does: not the
 * first holder's, not a later version over a name already shared, not one that
 * brings a flow nobody else has.
 *
 * The registry is real: an `ObjectKernel` with `ObjectQLPlugin`, booted to
 * `kernel:bootstrapped`, so the bare read asked beside each answer is the one
 * the bare doors refuse by. The other three install doors (a copy, a base's
 * customization package, the organization's) are pinned over a whole server in
 * `packages/qa/dogfood/test/flow-bare-address-ended-44414.dogfood.test.ts`.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
// The plugin reaches `@objectstack/runtime` through a lazy `import()`; its first
// load is paid here, at module top, never inside a clocked `it`.
import '@objectstack/runtime';
import { ObjectKernel } from '@objectstack/core';
import { ObjectQLPlugin, type ObjectQL } from '@objectstack/objectql';
import { MarketplaceInstallLocalPlugin } from './marketplace-install-local-plugin.js';
import { installerAuthService, withInstallerGrants } from './install-local-principal.fixtures.js';

type Bag = Record<string, any>;
type Handler = (c: any) => Promise<any>;

const ROUTE = '/api/v1/marketplace/install-local';
const HOLDER = 'com.acme.dispatch';
const INCOMING = 'com.acme.routing';
const SHARED = 'assign_technician';

const packageVersion = (id: string, version: string, flows: Record<string, string>): Bag => {
    const namespace = id.split('.').pop()!;
    return {
        id, name: namespace.toUpperCase(), namespace, type: 'app', version,
        flows: Object.entries(flows).map(([name, type]) => ({
            name, label: `${namespace} ${name}`, type, status: 'active', edges: [],
            nodes: [{ id: 'start', type: 'start', label: 'Start', ...(type === 'api' ? { config: { secretRef: 'hook_secret' } } : {}) }],
        })),
    };
};

let dir: string;
const kernels: ObjectKernel[] = [];
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'mil-flow-address-')); });
afterEach(async () => {
    while (kernels.length) {
        const k = kernels.pop()!;
        if (k.getState() === 'running') await k.shutdown();
    }
    rmSync(dir, { recursive: true, force: true });
    vi.restoreAllMocks();
});

/** The plugin over a REAL engine's `manifest` service and registry. */
async function boot() {
    const kernel = new ObjectKernel({ logger: { level: 'silent' }, gracefulShutdown: false } as never);
    kernels.push(kernel);
    await kernel.use(new ObjectQLPlugin());
    await kernel.bootstrap();
    const ql = kernel.getService<ObjectQL>('objectql');
    ql.registry.logLevel = 'silent';
    const routes = new Map<string, Handler>();
    const mount = (method: string) => (path: string, h: Handler) => routes.set(`${method} ${path}`, h);
    const hooks = new Map<string, () => Promise<void>>();
    const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
    const services: Record<string, unknown> = {
        manifest: kernel.getService('manifest'),
        auth: installerAuthService(),
        objectql: withInstallerGrants({
            convertPackageBodyForward: (body: unknown) => ql.convertPackageBodyForward(body),
            registry: ql.registry,
            get manifests() { return (ql as unknown as { manifests: Map<string, unknown> }).manifests; },
            syncSchemas: async () => undefined,
        }),
        'http-server': { getRawApp: () => ({ get: mount('GET'), post: mount('POST'), delete: mount('DELETE') }) },
    };
    const plugin = new MarketplaceInstallLocalPlugin({ controlPlaneUrl: 'off', storageDir: dir });
    const p = plugin as unknown as Record<string, unknown>;
    p.bindArtifactHandlers = async () => undefined;
    p.applySideEffects = async () => ({ translationsLoaded: 0, seeded: { mode: 'none' } });
    await plugin.start({
        hook: (e: string, h: () => Promise<void>) => hooks.set(e, h),
        getService: (name: string) => {
            if (!(name in services)) throw new Error(`no ${name}`);
            return services[name];
        },
        logger,
    } as never);
    await hooks.get('kernel:ready')?.();

    /** Installs `manifest` as a reader of `language`; the lines its answer carries for an ended address. */
    const install = async (manifest: Bag, language?: string): Promise<Bag[]> => {
        const url = `http://localhost:3000${ROUTE}`;
        const res = await routes.get(`POST ${ROUTE}`)!({
            req: {
                url, raw: new Request(url, language ? { headers: { 'accept-language': language } } : {}),
                json: async () => ({ manifest }), param: () => undefined,
            },
            json: (payload: any, status?: number) => ({ payload, status: status ?? 200 }),
        });
        expect(res.status, JSON.stringify(res.payload)).toBe(200);
        expect(res.payload.data.hotLoaded).toBe(true);
        return (res.payload.data.advisories ?? []).filter((a: Bag) => a.rule === 'flow-bare-address-ended');
    };
    const bare = (): string => {
        try {
            return ql.registry.resolveItem<Bag>('flow', SHARED)?.label ?? 'none';
        } catch (e: any) {
            return String(e.status);
        }
    };
    const warned = () => logger.warn.mock.calls.map(([line]) => String(line)).filter((line) => line.includes('bare address'));
    return { install, bare, warned, ql };
}

describe('install-local says which flow\'s bare address an install ended', () => {
    it('the install that brings the second holder, once: in the answer, in the reader\'s language, and in the log', async () => {
        const { install, bare, warned } = await boot();
        expect(await install(packageVersion(HOLDER, '1.0.0', { [SHARED]: 'api' }))).toEqual([]);
        expect(bare()).toBe(`dispatch ${SHARED}`);

        const ended = await install(packageVersion(INCOMING, '1.0.0', { [SHARED]: 'autolaunched', own_flow: 'autolaunched' }), 'zh-CN');
        expect(bare()).toBe('409');
        expect(ended).toHaveLength(1);
        expect(ended[0]).toMatchObject({ severity: 'warning', where: `flow "${SHARED}"`, path: '' });
        expect(ended[0]!.hint).toContain(`${HOLDER}: /api/v1/automation/hooks/dispatch/${SHARED}/HOOK_ID`);
        expect(ended[0]!.hint).toContain(`${INCOMING}: /api/v1/automation/routing/${SHARED}/trigger`);
        expect(ended[0]!.userMessage).toContain(`流程“dispatch ${SHARED}”的短地址已失效`);
        expect(warned()).toHaveLength(1);
        expect(warned()[0]).toContain(`installed ${INCOMING}: `);

        // The pair stands: an upgrade that changes nothing about the address says nothing.
        expect(await install(packageVersion(INCOMING, '1.1.0', { [SHARED]: 'autolaunched' }))).toEqual([]);
        expect(bare()).toBe('409');
    });

    it('the upgrade that adds the second flow, and nothing beside a disabled holder', async () => {
        const { install, bare } = await boot();
        await install(packageVersion(HOLDER, '1.0.0', { [SHARED]: 'autolaunched' }));
        expect(await install(packageVersion(INCOMING, '1.0.0', { own_flow: 'autolaunched' }))).toEqual([]);
        expect(await install(packageVersion(INCOMING, '2.0.0', { own_flow: 'autolaunched', [SHARED]: 'autolaunched' }))).toHaveLength(1);
        expect(bare()).toBe('409');

        const second = await boot();
        await second.install(packageVersion(HOLDER, '1.0.0', { [SHARED]: 'autolaunched' }));
        second.ql.registry.disablePackage(HOLDER);
        expect(await second.install(packageVersion(INCOMING, '1.0.0', { [SHARED]: 'autolaunched' }))).toEqual([]);
        expect(second.bare()).toBe(`routing ${SHARED}`);
    });
});
