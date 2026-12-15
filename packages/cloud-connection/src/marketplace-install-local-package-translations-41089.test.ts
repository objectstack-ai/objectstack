// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#41089] The install door replaces a package's translations, and its
 * uninstall withdraws them, with no restart.
 *
 * `applySideEffects` loaded a package's bundles with `loadTranslations`, which
 * deep-merges: a key the new version dropped (a field's `help`, an option
 * label, a view name) stayed served after the reinstall or upgrade answered
 * 200, and the uninstall withdrew nothing at all. The step also sat behind
 * "the package ships bundles", so a version that ships none could not clear
 * its predecessor's. Measured on the live instance with hotcrm (the card).
 *
 * The door now hands the bundles to the slot's `replacePackageTranslations`
 * under the install's id whatever their number, and the uninstall hands it
 * nothing under the same id. A third-party engine without the seam is loaded
 * as before and warned about once. Over a REAL engine and `manifest` service
 * (the `composed-uninstall` harness), with the kernel's in-memory i18n
 * fallback in the slot; `FileI18nAdapter`'s seam is pinned in service-i18n.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
// The plugin reaches `@objectstack/runtime` through a lazy `import()`; its first
// load is paid here, at module top, never inside a clocked `it`.
import { AppPlugin } from '@objectstack/runtime';
import { ObjectKernel, createMemoryI18n } from '@objectstack/core';
import type { II18nService } from '@objectstack/spec/contracts';
import { ObjectQLPlugin, type ObjectQL } from '@objectstack/objectql';
import { MarketplaceInstallLocalPlugin } from './marketplace-install-local-plugin.js';
import { installerAuthService, withInstallerGrants } from './install-local-principal.fixtures.js';

type Bag = Record<string, any>;
type Handler = (c: any) => Promise<any>;

const ROUTE = '/api/v1/marketplace/install-local';
const APP = 'com.probe.crm';
const HELP = 'objects.probecrm_account.fields.name.help';
const LABEL = 'objects.probecrm_account.fields.name.label';

const ZH_V1 = { 'zh-CN': { objects: { probecrm_account: { fields: { name: { label: '客户名称', help: '公司或组织的法定名称' } } } } } };
const ZH_V2 = { 'zh-CN': { objects: { probecrm_account: { fields: { name: { label: '客户名称' } } } } } };

const body = (version: string, translations?: unknown[]): Bag => ({
    id: APP, name: 'probecrm', namespace: 'probecrm', version, type: 'app',
    objects: [{ name: 'probecrm_account', label: 'Account', fields: { name: { type: 'text', label: 'Name' } } }],
    ...(translations ? { translations } : {}),
});

let dir: string;
const kernels: ObjectKernel[] = [];
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'mil-package-translations-')); });
afterEach(async () => {
    while (kernels.length) {
        const k = kernels.pop()!;
        if (k.getState() === 'running') await k.shutdown();
    }
    rmSync(dir, { recursive: true, force: true });
    vi.restoreAllMocks();
});

/** The plugin over a REAL engine and `manifest` service, `i18n` in the slot, booted to `kernel:ready`. */
async function bootPlugin(i18n: any) {
    const kernel = new ObjectKernel({ logger: { level: 'silent' }, gracefulShutdown: false } as never);
    kernels.push(kernel);
    await kernel.use(new ObjectQLPlugin());
    await kernel.bootstrap();
    const ql = kernel.getService<ObjectQL>('objectql');
    ql.registry.logLevel = 'silent';
    const routes = new Map<string, Handler>();
    const rawApp = {
        get: (p: string, h: Handler) => routes.set(`GET ${p}`, h),
        post: (p: string, h: Handler) => routes.set(`POST ${p}`, h),
        delete: (p: string, h: Handler) => routes.set(`DELETE ${p}`, h),
    };
    const hooks = new Map<string, () => Promise<void>>();
    const services: Record<string, unknown> = {
        manifest: kernel.getService('manifest'),
        auth: installerAuthService(),
        objectql: withInstallerGrants({
            convertPackageBodyForward: (b: unknown) => ql.convertPackageBodyForward(b),
            registry: ql.registry,
            syncSchemas: async () => undefined,
        }),
        i18n,
    };
    const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
    const ctx = {
        hook: (e: string, h: () => Promise<void>) => hooks.set(e, h),
        getService: (name: string) => {
            if (name === 'http-server') return { getRawApp: () => rawApp };
            if (!(name in services)) throw new Error(`no ${name}`);
            return services[name];
        },
        registerService: (name: string, svc: unknown) => { services[name] = svc; },
        logger,
        trigger: async () => undefined,
    };
    const plugin = new MarketplaceInstallLocalPlugin({ controlPlaneUrl: 'off', storageDir: dir });
    // Side readers this harness carries no services for; the i18n step of
    // `applySideEffects` is what is pinned, and it runs for real.
    const p = plugin as unknown as Record<string, unknown>;
    p.bindArtifactHandlers = async () => undefined;
    p.maybeHealSampleData = async () => ({ seeded: { mode: 'none' } });
    await plugin.start(ctx as never);
    await hooks.get('kernel:ready')?.();
    const request = (manifestId?: string, reqBody?: Bag) => {
        const json = vi.fn((payload: any, status?: number) => ({ payload, status: status ?? 200 }));
        return {
            req: {
                url: `http://localhost:3000${ROUTE}${manifestId ? `/${manifestId}` : ''}`,
                raw: new Request('http://localhost:3000/x'),
                json: async () => reqBody ?? {},
                param: (name: string) => (name === 'manifestId' ? manifestId : undefined),
                header: () => undefined,
                query: () => undefined,
            },
            json,
        };
    };
    const install = async (manifest: Bag) => {
        const res = await routes.get(`POST ${ROUTE}`)!(request(undefined, { manifest }));
        expect(res.status, JSON.stringify(res.payload)).toBe(200);
        return res;
    };
    const uninstall = async (manifestId: string) => {
        const res = await routes.get(`DELETE ${ROUTE}/:manifestId`)!(request(manifestId));
        expect(res.status, JSON.stringify(res.payload)).toBe(200);
        return res;
    };
    const warnings = () => logger.warn.mock.calls.map((c: unknown[]) => String(c[0]));
    return { install, uninstall, warnings };
}

describe('[#41089] install-local replaces a package\'s translations (built-in engine)', () => {
    it('an upgrade that drops a field\'s help stops serving it at once (the card)', async () => {
        const i18n = createMemoryI18n();
        const door = await bootPlugin(i18n);
        await door.install(body('1.0.0', [ZH_V1]));
        expect(i18n.t(HELP, 'zh-CN')).toBe('公司或组织的法定名称');

        const res = await door.install(body('1.1.0', [ZH_V2]));

        expect(res.payload.data.translationsLoaded).toBe(1);
        expect(i18n.t(HELP, 'zh-CN')).toBe(HELP);
        expect(i18n.t(LABEL, 'zh-CN')).toBe('客户名称');
    });

    it('a version that ships no translations at all clears its predecessor\'s', async () => {
        const i18n = createMemoryI18n();
        const door = await bootPlugin(i18n);
        await door.install(body('1.0.0', [ZH_V1]));

        const res = await door.install(body('1.1.0'));

        expect(res.payload.data.translationsLoaded).toBe(0);
        expect(i18n.t(LABEL, 'zh-CN')).toBe(LABEL);
    });

    it('an uninstall withdraws the package\'s translations; a platform plugin\'s rows stay', async () => {
        const i18n = createMemoryI18n();
        const door = await bootPlugin(i18n);
        i18n.loadTranslations('zh-CN', { objects: { sys_user: { label: '用户' } } });
        await door.install(body('1.0.0', [ZH_V1]));

        await door.uninstall(APP);

        expect(i18n.t(LABEL, 'zh-CN')).toBe(LABEL);
        expect(i18n.t(HELP, 'zh-CN')).toBe(HELP);
        expect(i18n.t('objects.sys_user.label', 'zh-CN')).toBe('用户');
    });

    it('an app loaded at boot and then reinstalled over the running server serves only the new version', async () => {
        const i18n = createMemoryI18n();
        const door = await bootPlugin(i18n);
        // The boot load: AppPlugin, the same i18n slot, the same id.
        const bootCtx = {
            logger: { info: vi.fn(), error: vi.fn(), warn: vi.fn(), debug: vi.fn() },
            registerService: vi.fn(),
            getService: (name: string) => (name === 'i18n' ? i18n : name === 'objectql' ? { registry: {} } : undefined),
            getServices: vi.fn(),
            hook: vi.fn(),
            trigger: vi.fn(),
        };
        await new AppPlugin(body('1.0.0', [ZH_V1])).start!(bootCtx as never);
        expect(i18n.t(HELP, 'zh-CN')).toBe('公司或组织的法定名称');

        await door.install(body('1.1.0', [ZH_V2]));

        expect(i18n.t(HELP, 'zh-CN')).toBe(HELP);
    });
});

describe('[#41089] a third-party engine without the seam keeps today\'s behaviour, warned once', () => {
    it('install loads through loadTranslations and warns once; an uninstall cannot withdraw and says nothing more', async () => {
        const loaded: string[] = [];
        const engine = { loadTranslations: (locale: string) => { loaded.push(locale); } };
        const door = await bootPlugin(engine);

        await door.install(body('1.0.0', [ZH_V1]));
        await door.install(body('1.1.0', [ZH_V2]));
        await door.uninstall(APP);

        expect(loaded).toEqual(['zh-CN', 'zh-CN']);
        const said = door.warnings().filter((w) => w.includes('has no replacePackageTranslations'));
        expect(said).toHaveLength(1);
        expect(said[0]).toContain('still served until the runtime restarts');
    });
});

// [#41419] The seam is the DECLARED `II18nService.replacePackageTranslations`.
// Two contract doubles, typed against the contract: one that implements the
// whole-set replace (the door calls it under the install's id, and never the
// merge), and one that implements neither optional member (the door loads
// through `loadTranslations`, warns once, and does not crash on uninstall).
describe('[#41419] the install door drives the declared II18nService seam', () => {
    const minimal = (): II18nService => ({
        t: (key) => key,
        getTranslations: () => ({}),
        loadTranslations: vi.fn(),
        getLocales: () => [],
    });

    it('a double that implements both: install, upgrade and uninstall go through replacePackageTranslations only', async () => {
        const replacePackageTranslations = vi.fn();
        const i18n: II18nService = { ...minimal(), replacePackageTranslations, replaceAuthoredTranslations: vi.fn() };
        const door = await bootPlugin(i18n);

        await door.install(body('1.0.0', [ZH_V1]));
        await door.install(body('1.1.0', [ZH_V2]));
        await door.uninstall(APP);

        expect(replacePackageTranslations.mock.calls).toEqual([
            [APP, [ZH_V1]],
            [APP, [ZH_V2]],
            [APP, {}],
        ]);
        expect(i18n.loadTranslations).not.toHaveBeenCalled();
        expect(door.warnings().filter((w) => w.includes('replacePackageTranslations'))).toEqual([]);
    });

    it('a double that implements neither: merged through loadTranslations, warned once, uninstall answers 200', async () => {
        const i18n = minimal();
        const door = await bootPlugin(i18n);

        await door.install(body('1.0.0', [ZH_V1]));
        await door.uninstall(APP);

        expect(i18n.loadTranslations).toHaveBeenCalledWith('zh-CN', ZH_V1['zh-CN']);
        expect(door.warnings().filter((w) => w.includes('has no replacePackageTranslations'))).toHaveLength(1);
    });
});
