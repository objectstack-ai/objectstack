// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0146 D10] Step 1c-arrangement of `POST /api/v1/marketplace/install-local`
 * — an extended object's whole arrangement is the paired `.custom` package's,
 * judged at the marketplace install beside the `__c` reservation, before the
 * manifest service sees the artifact.
 *
 * The verdict is `@objectstack/metadata-protocol`'s `judgeExtensionArrangement`,
 * the save door's own; its sentence is pinned in that package. What is pinned
 * here is the door:
 *
 *  - a plain package whose extension writes `fieldGroups` (or `relatedLists`)
 *    stops the install `422 VALIDATION_ERROR` (this door's existing body
 *    refusal), one row per key in `details.refusals`, prescribing `place`,
 *    before any write: nothing registered, no ledger entry;
 *  - each `packages[]` entry is judged under its own id;
 *  - the refusal comes before the install-mode judgement;
 *  - the `.custom` pair's arrangement installs (into its writable pair), and
 *    so does a vendor extension that places what it brings with `place`.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
// The install binds the package's handlers through `@objectstack/runtime` (a
// lazy `import()` inside the plugin); its first load is paid here, at module
// top — never inside a clocked `it` (`scripts/check-test-source-alias.mjs`).
import '@objectstack/runtime';
import { judgeExtensionArrangement } from '@objectstack/metadata-protocol';
import { MarketplaceInstallLocalPlugin } from './marketplace-install-local-plugin.js';
import { installerAuthService, withInstallerGrants } from './install-local-principal.fixtures.js';

/** [#44074] The protocol below is a set of fake doors; a pair install's judge and undo stand in with it. */
vi.mock('@objectstack/metadata-protocol', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@objectstack/metadata-protocol')>()),
    ...(await import('./pair-install-doors.fixtures.js')).standInPairDoors,
}));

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
/** object → its installed owner's package id, as the registry's `getObjectOwner` answers it (empty: no owner answered). */
let OWNERS: Record<string, string> = {};
/** object → each package's contribution, as the registry's `getObjectContributors` answers it (ADR-0168 D3.1). */
let CONTRIBUTORS: Record<string, Array<{ packageId: string; ownership: string; definition?: unknown }>> = {};

function makeCtx(rawApp: any, installed: Array<{ id: string; type?: string; namespace?: string; dependencies?: Record<string, string> }>, holdings: Holdings) {
    const hooks = new Map<string, any>();
    const registered: any[] = [];
    const saved: Array<[string, string]> = [];
    // [ADR-0146 D3] BASE declares the namespace its pair's is derived from,
    // as `customizationPairManifestRefusal` reads it.
    const records = installed.map((p) => ({
        manifest: { id: p.id, version: '1.0.0', ...(p.id === BASE ? { namespace: 'crm' } : {}), ...(p.type ? { type: p.type } : {}), ...(p.namespace ? { namespace: p.namespace } : {}), ...(p.dependencies ? { dependencies: p.dependencies } : {}) },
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
                getObjectOwner: (name: string) => (name in OWNERS ? { packageId: OWNERS[name], definition: { name } } : undefined),
                getObjectContributors: (name: string) => CONTRIBUTORS[name] ?? [],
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
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'mil-ext-arrangement-')); });
afterEach(() => { rmSync(dir, { recursive: true, force: true }); vi.restoreAllMocks(); });

const BASE_HOLDINGS: Holdings = {
    [BASE]: {
        dashboard: [{ name: 'crm_board', label: 'Board' }],
        object: [{ name: 'crm_account' }],
    },
};

async function install(
    manifest: Record<string, unknown>,
    installed: Array<{ id: string; type?: string; namespace?: string; dependencies?: Record<string, string> }> = [{ id: BASE }],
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

const GROUPS = [{ key: 'basic', label: 'Basics', fields: ['name', 'region__c'] }];
const TABS = ['crm_contact', { list: 'crm_task', hidden: true }];

const extension = (extra: Record<string, unknown>) => ({ extend: 'crm_account', ...extra });

/** The refusal this file pins: the door's envelope and code, every key located, nothing written. */
function expectRefused(out: Awaited<ReturnType<typeof install>>, expected: ReturnType<typeof judgeExtensionArrangement>) {
    expect(expected.length).toBeGreaterThan(0);
    expect(out.res.status, JSON.stringify(out.res.payload)).toBe(422);
    expect(out.res.payload?.success).toBe(false);
    expect(out.res.payload?.error?.code).toBe('VALIDATION_ERROR');
    expect(out.res.payload.error.details.refusals).toEqual(expected);
    expect(out.res.payload.error.message).toContain(expected[0]!.message);
    expect(out.res.payload.error.message).toContain('`place`');
    expect(out.res.payload.error.message).toContain('Nothing was installed or written.');
    expect(out.registered).toEqual([]);
    expect(out.ledger).toEqual([]);
}

describe('install-local 1c-arrangement — an extended object\'s arrangement is the `.custom` pair\'s (ADR-0146 D10)', () => {
    it('a plain package whose extension writes `fieldGroups` is refused 422, once, prescribing `place`; nothing is registered', async () => {
        const manifest = { id: PARTNER, version: '1.0.0', dependencies: deps(BASE), objectExtensions: [extension({ fieldGroups: GROUPS })] };
        const out = await install(manifest);
        expectRefused(out, judgeExtensionArrangement({ packageId: PARTNER, objectExtensions: manifest.objectExtensions }));
        expect(out.res.payload.error.details.refusals.map((r: any) => [r.packageId, r.path, r.key])).toEqual([
            [PARTNER, 'objectExtensions[0].fieldGroups', 'fieldGroups'],
        ]);
    });

    it('a plain package whose extension writes `relatedLists` is refused too, and both keys are one row each', async () => {
        const manifest = { id: PARTNER, version: '1.0.0', dependencies: deps(BASE), objectExtensions: [extension({ fieldGroups: GROUPS, relatedLists: TABS })] };
        const out = await install(manifest);
        expectRefused(out, judgeExtensionArrangement({ packageId: PARTNER, objectExtensions: manifest.objectExtensions }));
        expect(out.res.payload.error.details.refusals.map((r: any) => r.key)).toEqual(['fieldGroups', 'relatedLists']);
    });

    it('a `packages[]` artifact: each entry is judged under its own id', async () => {
        const out = await install({
            id: 'com.acme.bundle', version: '1.0.0',
            packages: [
                { manifest: { id: PARTNER, version: '1.0.0', dependencies: deps(BASE), objectExtensions: [extension({ relatedLists: TABS })] } },
                { manifest: { id: PAIR, version: '1.0.0', namespace: 'crm_custom', dependencies: deps(BASE), objectExtensions: [extension({ relatedLists: TABS })] } },
            ],
        });
        expect(out.res.status, JSON.stringify(out.res.payload)).toBe(422);
        expect(out.res.payload.error.details.refusals.map((r: any) => [r.packageId, r.path])).toEqual([
            [PARTNER, 'objectExtensions[0].relatedLists'],
        ]);
        expect(out.registered).toEqual([]);
        expect(out.ledger).toEqual([]);
    });

    it('is asked before the install-mode judgement, so an `unmanaged` request is refused by it too', async () => {
        const manifest = { id: PARTNER, version: '1.0.0', dependencies: deps(BASE), objectExtensions: [extension({ fieldGroups: GROUPS })] };
        expectRefused(
            await install(manifest, undefined, undefined, { installMode: 'unmanaged' }),
            judgeExtensionArrangement({ packageId: PARTNER, objectExtensions: manifest.objectExtensions }),
        );
    });

    it('CONTROL: the `.custom` pair\'s arrangement installs, and so does a vendor extension that places with `place`', async () => {
        const pair = await install({
            id: PAIR, version: '1.0.0', namespace: 'crm_custom', dependencies: deps(BASE),
            objectExtensions: [extension({ fields: { region__c: { type: 'text', label: 'Region' } }, fieldGroups: GROUPS, relatedLists: TABS })],
        });
        expect(pair.res.status, JSON.stringify(pair.res.payload)).toBe(200);
        // [ADR-0146 D3] Into its writable pair, through the save door.
        expect(pair.registered).toEqual([]);
        expect(pair.saved).toEqual([['object_extension', 'crm_account']]);

        const vendor = await install({
            id: PARTNER, version: '1.0.0', dependencies: deps(BASE),
            objectExtensions: [extension({ fields: { tier: { type: 'text', label: 'Tier' } }, place: [{ field: 'tier', group: 'basic' }] })],
        });
        expect(vendor.res.status, JSON.stringify(vendor.res.payload)).toBe(200);
        expect(vendor.registered).toEqual([PARTNER]);
    });
});

/**
 * The maintainer's ruling on a `.custom` package that is not the extended
 * object's pair, verbatim: 「保存和安装都拒绝」. The install door judges the
 * writer by role (`pairsOf` of the object's owner), reading this act's
 * artifact first and the registry second, so it answers what the registry fold
 * serves once the artifact is installed.
 */
describe('install-local 1c-arrangement — a `.custom` package that is not the object\'s pair is refused (ADR-0146 D10)', () => {
    const SALES = 'com.acme.crm-sales';
    const LEGACY = `${SALES}.custom`;
    const PARTNER_PAIR = `${PARTNER}.custom`;
    /** BASE an App; a module of it; a partner App on it. */
    const ESTATE = [
        { id: BASE, type: 'app' },
        { id: SALES, type: 'module', namespace: 'crm_sales', dependencies: deps(BASE) },
        { id: PARTNER, type: 'app', dependencies: deps(BASE) },
    ];
    beforeEach(() => { OWNERS = { crm_account: BASE, crm_quote: SALES }; });
    afterEach(() => { OWNERS = {}; });

    it('another App\'s pair writing `fieldGroups` on the base\'s object is refused 422 once, naming the object\'s pair; nothing is installed', async () => {
        const manifest = {
            id: PARTNER_PAIR, version: '1.0.0', namespace: 'partner_custom', dependencies: deps(PARTNER),
            objectExtensions: [extension({ fieldGroups: GROUPS })],
        };
        const out = await install(manifest, ESTATE);
        expect(out.res.status, JSON.stringify(out.res.payload)).toBe(422);
        expect(out.res.payload?.error?.code).toBe('VALIDATION_ERROR');
        const refusals = out.res.payload.error.details.refusals;
        expect(refusals.map((r: any) => [r.packageId, r.path, r.key])).toEqual([[PARTNER_PAIR, 'objectExtensions[0].fieldGroups', 'fieldGroups']]);
        expect(refusals[0].message.split('(ADR-0146 D10)')[0]).toContain(`is '${PAIR}'`);
        expect(out.res.payload.error.message).toContain(refusals[0].message);
        expect(out.res.payload.error.message).toContain('Nothing was installed or written.');
        expect(out.registered).toEqual([]);
        expect(out.saved).toEqual([]);
        expect(out.ledger).toEqual([]);
    });

    it('CONTROL: an older per-package pair this act delivers installs, arranging its own module\'s object', async () => {
        // Not installed before this act: read off the artifact, it counts as
        // installed, as the fold reads it once the act is done.
        const out = await install({
            id: LEGACY, version: '1.0.0', namespace: 'crm_sales_custom', dependencies: deps(SALES),
            objectExtensions: [{ extend: 'crm_quote', fieldGroups: GROUPS }],
        }, ESTATE);
        expect(out.res.payload?.error?.details?.refusals ?? []).toEqual([]);
        expect(out.res.status, JSON.stringify(out.res.payload)).toBe(200);
    });

    it('…while the same older pair arranging the App\'s own object is refused: it is no pair of that object', async () => {
        const out = await install({
            id: LEGACY, version: '1.0.0', namespace: 'crm_sales_custom', dependencies: deps(SALES),
            objectExtensions: [extension({ relatedLists: TABS })],
        }, ESTATE);
        expect(out.res.status, JSON.stringify(out.res.payload)).toBe(422);
        expect(out.res.payload.error.details.refusals.map((r: any) => [r.packageId, r.key])).toEqual([[LEGACY, 'relatedLists']]);
    });

    it('an object this artifact delivers is judged by the delivering package\'s pairs, and a target nobody knows is not judged by role', async () => {
        const out = await install({
            id: 'com.acme.bundle', version: '1.0.0',
            packages: [
                { manifest: { id: 'com.acme.desk', version: '1.0.0', type: 'app', namespace: 'desk', objects: [{ name: 'desk_ticket', label: 'Ticket', fields: {} }] } },
                { manifest: { id: PARTNER_PAIR, version: '1.0.0', namespace: 'partner_custom', dependencies: deps(PARTNER), objectExtensions: [
                    { extend: 'desk_ticket', fieldGroups: GROUPS },
                    { extend: 'ghost_object', fieldGroups: GROUPS },
                ] } },
            ],
        }, ESTATE);
        expect(out.res.status, JSON.stringify(out.res.payload)).toBe(422);
        const refusals = out.res.payload.error.details.refusals;
        expect(refusals.map((r: any) => [r.packageId, r.path])).toEqual([[PARTNER_PAIR, 'objectExtensions[0].fieldGroups']]);
        expect(refusals[0].message).toContain("is 'com.acme.desk.custom'");
    });
});

/**
 * [ADR-0168 D3.1] The pair install pre-judges each object's default
 * visibility before any write: it moves only through the Setup door, so an
 * extension of the object's pair whose `sharingModel` differs from the value
 * the installed pair holds (a missing key is the app's default, either side)
 * refuses the whole install, naming every such object and Setup → Access
 * overview. The save door refuses the same body item by item; this step
 * makes the refusal whole.
 */
describe('install-local 1c-arrangement — a pair install does not move an object\'s default visibility (ADR-0168 D3.1)', () => {
    const APP_ESTATE = [{ id: BASE, type: 'app' }];
    const holding = (body: Record<string, unknown>) => [{ packageId: PAIR, ownership: 'extend', definition: { extend: 'crm_account', ...body } }];
    const pair = (...objectExtensions: Array<Record<string, unknown>>) => ({
        id: PAIR, version: '1.0.0', namespace: 'crm_custom', dependencies: deps(BASE), objectExtensions,
    });
    beforeEach(() => { OWNERS = { crm_account: BASE, crm_contact: BASE }; });
    afterEach(() => { OWNERS = {}; CONTRIBUTORS = {}; });

    function expectVisibilityRefused(out: Awaited<ReturnType<typeof install>>, objects: string[]) {
        expect(out.res.status, JSON.stringify(out.res.payload)).toBe(422);
        expect(out.res.payload?.error?.code).toBe('VALIDATION_ERROR');
        const refusals = out.res.payload.error.details.refusals;
        expect(refusals.map((r: any) => [r.object, r.key, r.packageId])).toEqual(objects.map((o) => [o, 'sharingModel', PAIR]));
        expect(out.res.payload.error.message).toContain('Setup → Access overview');
        expect(out.res.payload.error.message).toContain('Nothing was installed or written.');
        for (const object of objects) expect(out.res.payload.error.message).toContain(`'${object}'`);
        // Before any write: the save door was never reached.
        expect(out.saved).toEqual([]);
        expect(out.registered).toEqual([]);
    }

    it('a value other than the one the installed pair holds is refused whole, naming the object', async () => {
        CONTRIBUTORS = { crm_account: holding({ sharingModel: 'private' }) };
        expectVisibilityRefused(await install(pair(extension({ sharingModel: 'public_read_write' })), APP_ESTATE), ['crm_account']);
    });

    it('an entry that leaves the key out while the installed pair holds one is refused too (the save replaces the row whole)', async () => {
        CONTRIBUTORS = { crm_account: holding({ sharingModel: 'private' }) };
        expectVisibilityRefused(await install(pair(extension({ fields: { region__c: { type: 'text', label: 'Region' } } })), APP_ESTATE), ['crm_account']);
    });

    it('a value where the installed pair holds none is refused; with two objects, both are named', async () => {
        const out = await install(pair(
            extension({ sharingModel: 'private' }),
            { extend: 'crm_contact', sharingModel: 'public_read' },
        ), APP_ESTATE);
        expectVisibilityRefused(out, ['crm_account', 'crm_contact']);
    });

    it('CONTROL: the value the installed pair already holds installs, through the save door', async () => {
        CONTRIBUTORS = { crm_account: holding({ sharingModel: 'private' }) };
        const out = await install(pair(extension({ sharingModel: 'private', fields: { region__c: { type: 'text', label: 'Region' } } })), APP_ESTATE);
        expect(out.res.status, JSON.stringify(out.res.payload)).toBe(200);
        expect(out.saved).toEqual([['object_extension', 'crm_account']]);
    });
});
