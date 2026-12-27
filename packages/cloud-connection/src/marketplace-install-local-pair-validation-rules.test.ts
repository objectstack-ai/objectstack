// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#39731, ruling 7411414171 (B)] Step 1c-pair-rules of
 * `POST /api/v1/marketplace/install-local` — the rule-name judge at the
 * marketplace install, beside the `__c` field reservation and the
 * arrangement, before the manifest service or the pair's ensure door sees the
 * artifact.
 *
 * The verdict is `@objectstack/metadata-protocol`'s
 * `judgePairValidationRuleNames`, the save door's own; its sentences are
 * pinned in that package. What is pinned here is the door: a `.custom`
 * package's extension rule under a package rule's name, or unsuffixed, stops
 * the install `422 VALIDATION_ERROR` (this door's body refusal), one row per
 * rule in `details.refusals`, before any write — no ensure, no item saved,
 * nothing registered, no ledger entry; a suffixed rule of its own name and a
 * vendor package's plain rule install.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
// The install binds the package's handlers through `@objectstack/runtime` (a
// lazy `import()` inside the plugin); its first load is paid here, at module
// top — never inside a clocked `it` (`scripts/check-test-source-alias.mjs`).
import '@objectstack/runtime';
import { MarketplaceInstallLocalPlugin } from './marketplace-install-local-plugin.js';
import { installerAuthService, withInstallerGrants } from './install-local-principal.fixtures.js';

/** [#44074] The protocol below is a set of fake doors; a pair install's judge and undo stand in with it. */
vi.mock('@objectstack/metadata-protocol', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@objectstack/metadata-protocol')>()),
    ...(await import('./pair-install-doors.fixtures.js')).standInPairDoors,
}));

const rule = (name: string) => ({ type: 'script', name, message: 'No.', condition: 'record.amount > 100' });

type Handler = (c: any) => Promise<any>;

const ROUTE = 'POST /api/v1/marketplace/install-local';
const BASE = 'com.acme.crm';
const PAIR = 'com.acme.crm.custom';
const PARTNER = 'com.acme.partner';

const deps = (...ids: string[]) => Object.fromEntries(ids.map((id) => [id, '*']));

/** What each installed package holds, as the protocol's per-package listing answers it. */
type Holdings = Record<string, Record<string, Array<Record<string, unknown>>>>;

function makeRawApp() {
    const routes = new Map<string, Handler>();
    return {
        routes,
        get: (p: string, h: Handler) => routes.set(`GET ${p}`, h),
        post: (p: string, h: Handler) => routes.set(`POST ${p}`, h),
        delete: (p: string, h: Handler) => routes.set(`DELETE ${p}`, h),
    };
}

/**
 * A kernel whose registry holds `installed` (BASE read-only — a code or
 * marketplace package is in `manifests`) and whose protocol lists `holdings`.
 */
function makeCtx(rawApp: any, installed: Array<{ id: string; dependencies?: Record<string, string> }>, holdings: Holdings) {
    const hooks = new Map<string, any>();
    const registered: any[] = [];
    const saved: Array<[string, string]> = [];
    // [ADR-0146 D3] BASE declares the namespace its pair's is derived from,
    // as `customizationPairManifestRefusal` reads it.
    const records = installed.map((p) => ({
        manifest: { id: p.id, version: '1.0.0', ...(p.id === BASE ? { namespace: 'crm' } : {}), ...(p.dependencies ? { dependencies: p.dependencies } : {}) },
    }));
    const services: Record<string, any> = {
        manifest: { register: (m: any) => registered.push({ manifest: m }) },
        auth: installerAuthService(),
        objectql: withInstallerGrants({
            syncSchemas: async () => undefined,
            manifests: new Map(installed.some((p) => p.id === BASE) ? [[BASE, {}]] : []),
            registry: {
                getAllPackages: () => [...records, ...registered],
                getPackage: (id: string) => records.find((r) => r.manifest.id === id),
                // BASE owns the account and ships `credit_cap` for it.
                getObjectOwner: (name: string) => (name === 'crm_account' ? { packageId: BASE } : undefined),
                getObjectContributors: (name: string) => (name === 'crm_account'
                    ? [{ packageId: BASE, ownership: 'own', definition: { name, validations: [rule('credit_cap')] } }]
                    : []),
            },
        }),
        protocol: {
            getMetaItems: async ({ type, packageId }: { type: string; packageId?: string }) => ({
                type,
                items: (holdings[packageId ?? '']?.[type] ?? []).map((i) => ({ ...i, _packageId: packageId })),
            }),
            // [ADR-0146 D3] The pair's doors: a pair is installed into its
            // writable pair, each item through the save door.
            ensureCustomizationPackage: async () => ({ packageId: PAIR, created: true, writable: true }),
            saveMetaItem: async ({ type, name }: { type: string; name: string }) => { saved.push([type, name]); return { success: true }; },
            deletePackage: async () => ({ success: true, deletedCount: 0, failedCount: 0 }),
        },
        metadata: { get: async () => undefined },
    };
    return {
        registered,
        saved,
        ctx: {
            hook: (e: string, h: any) => hooks.set(e, h),
            getService: (name: string) => {
                if (name === 'http-server') return { getRawApp: () => rawApp };
                const svc = services[name];
                if (svc === undefined) throw new Error(`no ${name}`);
                return svc;
            },
            registerService: (name: string, svc: unknown) => { services[name] = svc; },
            logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
        },
        fire: async () => { await hooks.get('kernel:ready')?.(); },
    };
}

function makeC(body: any) {
    const json = vi.fn((payload: any, status?: number) => ({ payload, status: status ?? 200 }));
    return { req: { url: 'http://localhost:3000/x', raw: new Request('http://localhost:3000/x'), json: async () => body, param: () => undefined }, json };
}

let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'mil-pair-rules-')); });
afterEach(() => { rmSync(dir, { recursive: true, force: true }); vi.restoreAllMocks(); });

const BASE_HOLDINGS: Holdings = {
    [BASE]: {
        dashboard: [{ name: 'crm_board', label: 'Board' }],
        object: [{ name: 'crm_account' }],
    },
};

async function install(
    manifest: Record<string, unknown>,
    installed: Array<{ id: string; dependencies?: Record<string, string> }> = [{ id: BASE }],
    holdings: Holdings = BASE_HOLDINGS,
    extraBody: Record<string, unknown> = {},
) {
    const rawApp = makeRawApp();
    const k = makeCtx(rawApp, installed, holdings);
    const plugin = new MarketplaceInstallLocalPlugin({ controlPlaneUrl: 'off', storageDir: dir });
    await plugin.start(k.ctx as any);
    await k.fire();
    const res = await rawApp.routes.get(ROUTE)!(makeC({ manifest, ...extraBody }));
    const registered = k.registered.map((r) => r.manifest.id).filter((id) => id === manifest.id);
    return { res, registered, saved: k.saved, ledger: readdirSync(dir) };
}

const extension = (...names: string[]) => ({ extend: 'crm_account', validations: names.map(rule) });
const pair = (...names: string[]) => ({ id: PAIR, version: '1.0.0', namespace: 'crm_custom', dependencies: deps(BASE), objectExtensions: [extension(...names)] });

describe('install-local 1c-pair-rules — the rule-name judge at the marketplace install (ruling 7411414171 B)', () => {
    it('a pair rule under the package rule\'s name and an unsuffixed one are refused 422 before any write, one row each', async () => {
        const out = await install(pair('credit_cap', 'big_deal', 'mine__c'));
        expect(out.res.status, JSON.stringify(out.res.payload)).toBe(422);
        expect(out.res.payload?.error?.code).toBe('VALIDATION_ERROR');
        expect(out.res.payload.error.details.refusals.map((r: any) => [r.rule, r.path, r.holder])).toEqual([
            ['held_by_package', 'objectExtensions[0].validations[0].name', BASE],
            ['unsuffixed_in_pair', 'objectExtensions[0].validations[1].name', undefined],
        ]);
        expect(out.res.payload.error.message).toContain('credit_cap__c');
        expect(out.res.payload.error.message).toContain('Nothing was installed or written.');
        expect(out.saved).toEqual([]);
        expect(out.registered).toEqual([]);
        expect(out.ledger).toEqual([]);
    });

    it('CONTROL: the pair\'s suffixed rule of its own name installs into the pair; a vendor package\'s plain rule installs', async () => {
        const custom = await install(pair('mine__c'));
        expect(custom.res.status, JSON.stringify(custom.res.payload)).toBe(200);
        expect(custom.saved).toEqual([['object_extension', 'crm_account']]);

        const vendor = await install({ id: PARTNER, version: '1.0.0', dependencies: deps(BASE), objectExtensions: [extension('partner_check')] });
        expect(vendor.res.status, JSON.stringify(vendor.res.payload)).toBe(200);
        expect(vendor.registered).toEqual([PARTNER]);
    });
});
