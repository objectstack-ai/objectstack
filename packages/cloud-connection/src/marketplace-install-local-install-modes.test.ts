// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0131 D6] install-local's `installMode` — the door of the manifest key
 * `installModes`, at the real install seam (the plugin's own route, mounted
 * through `start()` + `kernel:ready`).
 *
 * Pinned, each with the zero-write evidence a refusal owes (no register, no
 * schema sync, no ledger entry, no import):
 *  - `installMode` is parsed against the key's enum; absent means `managed`;
 *  - the package must PERMIT the requested mode (`installModes`, absent meaning
 *    `['managed']`): `422 INSTALL_MODE_NOT_PERMITTED`, naming what it permits;
 *    an `installModes` its declaration refuses answers `PLUGIN_MANIFEST_INVALID`;
 *  - `unmanaged` under a walled REQUESTED posture: `409
 *    UNMANAGED_INSTALL_WALLED_POSTURE`, the import never called — with the lit
 *    control of a managed install on the same posture;
 *  - the `unmanaged` branch calls the import with ONE flat package body and the
 *    installer as actor, and runs none of the managed install's steps
 *    (register, ledger, sync); the answer names the base and `installedFrom`,
 *    and relays the import's `strippedLocks` — each protection lock the copy
 *    dropped, with the package's reason — as the import states it;
 *    the import's refusals are relayed with their own code, status and
 *    `details`, a 5xx's message withheld;
 *  - a managed install of a package whose namespace a WRITABLE base holds is
 *    refused `409 RESOURCE_CONFLICT` naming the base, on BOTH sources; a
 *    namespace held by a code package is not this refusal's.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
// The runtime binder the door's step 1d loads lazily — paid here, at module
// top, never inside a clocked `it` (`scripts/check-test-source-alias.mjs`).
import '@objectstack/runtime';
import { MarketplaceInstallLocalPlugin } from './marketplace-install-local-plugin.js';
import { declareInstallerPlatformOwner, installerAuthService, withInstallerGrants } from './install-local-principal.fixtures.js';
import { LocalManifestSource } from './local-manifest-source.js';
import { SEED_HISTORY_OBJECTS, seedLoadHistory } from './seed-load-history.fixtures.js';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import { assertEngineDeleteDispatch, assertEngineUpdateDispatch } from '@objectstack/metadata-core';

const ROUTE = '/api/v1/marketplace/install-local';
const INSTALLER = 'usr_installer';

type Handler = (c: any) => Promise<any>;

function makeC(body: any, sent?: { contentType: string; text: string }) {
    const json = vi.fn((payload: any, status?: number) => ({ payload, status: status ?? 200 }));
    // [#23914] `sent`: a body as the client sent it, served the way Hono 4.13's
    // `HonoRequest` serves one (`json()` is the cached `text()` then `JSON.parse`).
    const text = sent ? Promise.resolve(sent.text) : undefined;
    return {
        req: {
            url: `http://localhost:3000${ROUTE}`,
            raw: new Request(`http://localhost:3000${ROUTE}`),
            json: text ? () => text.then((t) => JSON.parse(t)) : async () => body,
            ...(sent ? { text: () => text, header: (n: string) => (n.toLowerCase() === 'content-type' ? sent.contentType : undefined) } : {}),
            param: () => undefined,
        },
        json,
    };
}

/** A namespace's holders, and the packages behind them, as the registry answers. */
interface RegistryState {
    owners?: Record<string, string[]>;
    packages?: Record<string, { manifest: Record<string, unknown> }>;
    /** Booted code packages — `engine.manifests`. */
    codePackages?: string[];
}

async function mount(dir: string, opts: {
    controlPlaneUrl?: string;
    importer?: ((request: any) => Promise<any>) | null;
    registry?: RegistryState;
} = {}) {
    const routes = new Map<string, Handler>();
    const rawApp = {
        get: (p: string, h: Handler) => routes.set(`GET ${p}`, h),
        post: (p: string, h: Handler) => routes.set(`POST ${p}`, h),
        delete: (p: string, h: Handler) => routes.set(`DELETE ${p}`, h),
    };
    const hooks = new Map<string, any>();
    const register = vi.fn(async () => undefined);
    const syncSchemas = vi.fn(async () => undefined);
    const importUnmanagedPackage = opts.importer === null ? undefined : vi.fn(opts.importer ?? (async (request: any) => ({
        sourcePackageId: request.manifest.id,
        sourceVersion: request.manifest.version,
        targetPackageId: `${request.manifest.id}-copy`,
        namespace: request.manifest.namespace,
        copiedCount: 2,
        copied: [{ type: 'object', name: 'crm_lead' }, { type: 'view', name: 'crm_lead_open' }],
        strippedLocks: [],
    })));
    const state = opts.registry ?? {};
    const services: Record<string, any> = {
        manifest: { register },
        auth: installerAuthService(INSTALLER),
        objectql: withInstallerGrants({
            syncSchemas,
            manifests: new Map((state.codePackages ?? []).map((id) => [id, { id }])),
            registry: {
                getAllPackages: () => [],
                getNamespaceOwners: (ns: string) => [...(state.owners?.[ns] ?? [])],
                getPackage: (id: string) => state.packages?.[id],
            },
        }, INSTALLER),
        ...(importUnmanagedPackage ? { protocol: { importUnmanagedPackage } } : {}),
    };
    const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
    const ctx = {
        hook: (e: string, h: any) => hooks.set(e, h),
        getService: (name: string) => {
            if (name === 'http-server') return { getRawApp: () => rawApp };
            const svc = services[name];
            if (svc === undefined) throw new Error(`no ${name}`);
            return svc;
        },
        logger,
    };
    const plugin = new MarketplaceInstallLocalPlugin({ controlPlaneUrl: opts.controlPlaneUrl ?? 'off', storageDir: dir });
    await plugin.start(ctx as any);
    await hooks.get('kernel:ready')?.();
    register.mockClear();
    return {
        install: (body: unknown) => routes.get(`POST ${ROUTE}`)!(makeC(body)),
        installSent: (contentType: string, text: string) => routes.get(`POST ${ROUTE}`)!(makeC(undefined, { contentType, text })),
        register,
        syncSchemas,
        importUnmanagedPackage,
        logger,
        ledgerHas: (id: string) => new LocalManifestSource(dir).read(id).entry !== null,
    };
}

/** A flat package body — its manifest fields beside its collections. */
function crm(extra: Record<string, unknown> = {}): Record<string, unknown> {
    return {
        id: 'com.example.crm',
        namespace: 'crm',
        version: '4.0.0',
        type: 'app',
        name: 'CRM',
        objects: [{ name: 'crm_lead', label: 'Lead', fields: { title: { type: 'text', label: 'Title' } } }],
        ...extra,
    };
}

/**
 * The compiled artifact `os package install <file>` sends: the manifest NESTED
 * under `manifest:`, the collections beside it, `id` / `version` hoisted.
 */
function compiledArtifact(manifestExtra: Record<string, unknown> = {}): Record<string, unknown> {
    const manifest = { id: 'com.example.crm', namespace: 'crm', version: '4.0.0', type: 'app', name: 'CRM', ...manifestExtra };
    return {
        manifest,
        id: manifest.id,
        version: manifest.version,
        objects: [{ name: 'crm_lead', label: 'Lead', fields: { title: { type: 'text', label: 'Title' } } }],
        data: [{ object: 'crm_lead', records: [{ title: 'First' }] }],
        i18n: { defaultLocale: 'en' },
    };
}

/** Serve one manifest snapshot from the cloud leg; the public fast-path is off. */
function serveSnapshot(manifest: unknown) {
    vi.stubEnv('OS_MARKETPLACE_PUBLIC_BASE_URL', 'off');
    vi.stubEnv('OS_CLOUD_API_KEY', 'svc-test-key');
    vi.stubGlobal('fetch', vi.fn(async () => new Response(
        JSON.stringify({ data: { manifest, version: '4.0.1', version_id: 'ver_2' } }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
    )));
}

const BOTH = ['managed', 'unmanaged'];

let dir: string;
let savedPosture: string | undefined;
beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'mil-install-modes-'));
    savedPosture = process.env.OS_TENANCY_POSTURE;
    delete process.env.OS_TENANCY_POSTURE;
});
afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
    if (savedPosture === undefined) delete process.env.OS_TENANCY_POSTURE;
    else process.env.OS_TENANCY_POSTURE = savedPosture;
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
});

describe('install-local — the requested `installMode`', () => {
    it('refuses a mode outside the key\'s enum with 400 INVALID_REQUEST, before anything else', async () => {
        const h = await mount(dir);
        const res = await h.install({ manifest: crm({ installModes: BOTH }), installMode: 'template' });
        expect(res.status).toBe(400);
        expect(res.payload.error.code).toBe('INVALID_REQUEST');
        expect(res.payload.error.message).toContain("'managed' or 'unmanaged'");
        expect(h.register).not.toHaveBeenCalled();
        expect(h.importUnmanagedPackage).not.toHaveBeenCalled();
    });

    it('an absent `installMode` is a managed install, exactly as before', async () => {
        const h = await mount(dir);
        const res = await h.install({ manifest: crm() });
        expect(res.status).toBe(200);
        expect(res.payload.data).not.toHaveProperty('installMode');
        expect(h.register).toHaveBeenCalledTimes(1);
        expect(h.importUnmanagedPackage).not.toHaveBeenCalled();
        expect(h.ledgerHas('com.example.crm')).toBe(true);
    });
});

describe('install-local — the package must permit the mode (`installModes`)', () => {
    it('refuses `unmanaged` for a package that declares no `installModes` (managed only) — 422, nothing written', async () => {
        const h = await mount(dir);
        const res = await h.install({ manifest: crm(), installMode: 'unmanaged' });
        expect(res.status).toBe(422);
        expect(res.payload.error.code).toBe('INSTALL_MODE_NOT_PERMITTED');
        expect(res.payload.error.details).toEqual({ installMode: 'unmanaged', permitted: ['managed'] });
        expect(res.payload.error.message).toContain("absent, which means ['managed']");
        expect(h.importUnmanagedPackage).not.toHaveBeenCalled();
        expect(h.register).not.toHaveBeenCalled();
        expect(h.ledgerHas('com.example.crm')).toBe(false);
    });

    it('refuses `managed` for a copy-only package — 422, naming `unmanaged`', async () => {
        const h = await mount(dir);
        const res = await h.install({ manifest: crm({ installModes: ['unmanaged'] }) });
        expect(res.status).toBe(422);
        expect(res.payload.error.code).toBe('INSTALL_MODE_NOT_PERMITTED');
        expect(res.payload.error.details.permitted).toEqual(['unmanaged']);
        expect(h.register).not.toHaveBeenCalled();
        expect(h.ledgerHas('com.example.crm')).toBe(false);
    });

    it('refuses an `installModes` its declaration refuses — PLUGIN_MANIFEST_INVALID, 400 for an inline manifest', async () => {
        const h = await mount(dir);
        const res = await h.install({ manifest: crm({ installModes: ['template'] }) });
        expect(res.status).toBe(400);
        expect(res.payload.error.code).toBe('PLUGIN_MANIFEST_INVALID');
        expect(res.payload.error.message).toContain('installModes');
        expect(h.register).not.toHaveBeenCalled();
    });

    it('reads `installModes` where a compiled artifact declares it — on its nested `manifest:`', async () => {
        const h = await mount(dir);
        const res = await h.install({ manifest: compiledArtifact({ installModes: BOTH }), installMode: 'unmanaged' });
        expect(res.status, JSON.stringify(res.payload)).toBe(200);
        expect(res.payload.data.installMode).toBe('unmanaged');
    });
});

describe('install-local — `unmanaged` under a walled REQUESTED posture', () => {
    // The request carries no organization, so under a wall the installer is
    // the deployment's declared platform owner.
    let restoreOwner: () => void;
    beforeEach(() => { restoreOwner = declareInstallerPlatformOwner(INSTALLER); });
    afterEach(() => restoreOwner());
    // An UNRECOGNISED posture value is read as walled by the same function
    // (pinned in `package-unmanaged-install.test.ts`); at this door the
    // install-capability admission refuses such a boot first, so it is not a
    // case this suite can reach.
    for (const posture of ['isolated']) {
        it(`'${posture}': 409 UNMANAGED_INSTALL_WALLED_POSTURE naming the posture, the import never called, nothing written`, async () => {
            process.env.OS_TENANCY_POSTURE = posture;
            const h = await mount(dir);
            const res = await h.install({ manifest: crm({ installModes: BOTH }), installMode: 'unmanaged' });
            expect(res.status).toBe(409);
            expect(res.payload.error.code).toBe('UNMANAGED_INSTALL_WALLED_POSTURE');
            expect(res.payload.error.details.posture).toBe(posture);
            expect(h.importUnmanagedPackage).not.toHaveBeenCalled();
            expect(h.register).not.toHaveBeenCalled();
            expect(h.syncSchemas).not.toHaveBeenCalled();
            expect(h.ledgerHas('com.example.crm')).toBe(false);
        });
    }

    it('CONTROL: the same package installed MANAGED under `isolated` installs', async () => {
        process.env.OS_TENANCY_POSTURE = 'isolated';
        const h = await mount(dir);
        const res = await h.install({ manifest: crm({ installModes: BOTH }), installMode: 'managed' });
        expect(res.status, JSON.stringify(res.payload)).toBe(200);
        expect(h.register).toHaveBeenCalledTimes(1);
    });
});

describe('install-local — the `unmanaged` branch is the import, and nothing of the managed install', () => {
    it('hands the import ONE flat package body and the installer as actor; registers, ledgers and syncs nothing', async () => {
        const h = await mount(dir);
        const res = await h.install({ manifest: compiledArtifact({ installModes: BOTH }), installMode: 'unmanaged' });
        expect(res.status, JSON.stringify(res.payload)).toBe(200);

        expect(h.importUnmanagedPackage).toHaveBeenCalledTimes(1);
        const request = h.importUnmanagedPackage!.mock.calls[0]![0];
        expect(request.actor).toBe(INSTALLER);
        // Flat: the nested manifest's fields beside the collections, no `manifest:` left.
        expect(request.manifest).not.toHaveProperty('manifest');
        expect(request.manifest).toMatchObject({
            id: 'com.example.crm', namespace: 'crm', version: '4.0.0', installModes: BOTH,
        });
        expect(Array.isArray(request.manifest.objects)).toBe(true);

        expect(h.register).not.toHaveBeenCalled();
        expect(h.syncSchemas).not.toHaveBeenCalled();
        expect(h.ledgerHas('com.example.crm')).toBe(false);
    });

    it('answers the copy: mode, base, items, and `installedFrom` — and says the sample data was not loaded', async () => {
        const h = await mount(dir);
        const res = await h.install({ manifest: compiledArtifact({ installModes: BOTH }), installMode: 'unmanaged' });
        expect(res.payload.success).toBe(true);
        expect(res.payload.data).toMatchObject({
            manifestId: 'com.example.crm',
            installMode: 'unmanaged',
            targetPackageId: 'com.example.crm-copy',
            namespace: 'crm',
            copiedCount: 2,
            installedFrom: { packageId: 'com.example.crm', version: '4.0.0' },
            seeded: { mode: 'skipped' },
        });
        expect(res.payload.data.seeded.reason).toContain('sample data was not loaded');
        expect(res.payload.data).not.toHaveProperty('hotLoaded');
        expect(res.payload.data).not.toHaveProperty('storageDir');
        // Recorded for information on the operator log too.
        const info = h.logger.info.mock.calls.map((call: any[]) => String(call[0])).join('\n');
        expect(info).toContain("installed com.example.crm unmanaged: 2 item(s) copied into the environment base 'com.example.crm-copy'");
        expect(info).toContain('installed from com.example.crm@4.0.0');
    });

    it('relays each protection lock the copy dropped, as the import states it — the package\'s reason verbatim', async () => {
        const strippedLocks = [
            { type: 'view', name: 'crm_lead_open', lock: 'full', reason: 'Board-pack figures — edit the source package.' },
            { type: 'app', name: 'crm', lock: 'no-delete' },
        ];
        const h = await mount(dir, {
            importer: async (request: any) => ({
                sourcePackageId: request.manifest.id,
                targetPackageId: `${request.manifest.id}-copy`,
                namespace: request.manifest.namespace,
                copiedCount: 3,
                copied: [{ type: 'object', name: 'crm_lead' }, { type: 'view', name: 'crm_lead_open' }, { type: 'app', name: 'crm' }],
                strippedLocks,
            }),
        });
        const res = await h.install({ manifest: crm({ installModes: BOTH }), installMode: 'unmanaged' });
        expect(res.status, JSON.stringify(res.payload)).toBe(200);
        expect(res.payload.data.strippedLocks).toEqual(strippedLocks);
    });

    it('relays each change the copy made to an item it copied (`notes`), as the import states it', async () => {
        const notes = [
            { type: 'form', name: 'crm_contact_us', label: 'Contact us', code: 'form_public_link_removed', publicLink: 'contact-us' },
        ];
        const h = await mount(dir, {
            importer: async (request: any) => ({
                sourcePackageId: request.manifest.id,
                targetPackageId: `${request.manifest.id}-copy`,
                namespace: request.manifest.namespace,
                copiedCount: 1,
                copied: [{ type: 'form', name: 'crm_contact_us' }],
                strippedLocks: [],
                notes,
            }),
        });
        const res = await h.install({ manifest: crm({ installModes: BOTH }), installMode: 'unmanaged' });
        expect(res.status, JSON.stringify(res.payload)).toBe(200);
        expect(res.payload.data.notes).toEqual(notes);
    });

    it('a copy that changed nothing answers no `notes` at all', async () => {
        const h = await mount(dir);
        const res = await h.install({ manifest: crm({ installModes: BOTH }), installMode: 'unmanaged' });
        expect(res.status).toBe(200);
        expect(res.payload.data).not.toHaveProperty('notes');
    });

    it('a copy that dropped no lock answers an empty `strippedLocks`', async () => {
        const h = await mount(dir);
        const res = await h.install({ manifest: crm({ installModes: BOTH }), installMode: 'unmanaged' });
        expect(res.status).toBe(200);
        expect(res.payload.data.strippedLocks).toEqual([]);
    });

    it('a package with no seed data answers no `seeded` at all', async () => {
        const h = await mount(dir);
        const res = await h.install({ manifest: crm({ installModes: BOTH }), installMode: 'unmanaged' });
        expect(res.status).toBe(200);
        expect(res.payload.data).not.toHaveProperty('seeded');
    });

    it('relays the import\'s refusal with its own code, status, message and `details` — no `issues`', async () => {
        const refusal = Object.assign(new Error("Package 'com.example.crm' cannot be installed unmanaged: `jobs` — 1 'job' item(s)."), {
            code: 'UNMANAGED_INSTALL_UNCOPYABLE',
            status: 422,
            details: { findings: [{ key: 'jobs', reason: 'runtime-uncreatable' }] },
            issues: [{ path: 'jobs', message: 'x' }],
        });
        const h = await mount(dir, { importer: async () => { throw refusal; } });
        const res = await h.install({ manifest: crm({ installModes: BOTH }), installMode: 'unmanaged' });
        expect(res.status).toBe(422);
        expect(res.payload.error).toEqual({
            code: 'UNMANAGED_INSTALL_UNCOPYABLE',
            message: refusal.message,
            details: { findings: [{ key: 'jobs', reason: 'runtime-uncreatable' }] },
        });
    });

    it('withholds a 5xx\'s message and logs it', async () => {
        const h = await mount(dir, {
            importer: async () => { throw Object.assign(new Error('SQLITE_ERROR: disk I/O error'), { status: 500 }); },
        });
        const res = await h.install({ manifest: crm({ installModes: BOTH }), installMode: 'unmanaged' });
        expect(res.status).toBe(500);
        expect(res.payload.error.message).not.toContain('SQLITE_ERROR');
        expect(res.payload.error.message).toContain('the reason is in the server log');
        expect(h.logger.warn.mock.calls.map((call: any[]) => String(call[0])).join('\n')).toContain('SQLITE_ERROR');
    });

    // A 4xx refusal either carries its reason in the body, or writes the log
    // line the body points at. Each throw below resolves to a 4xx through a
    // declaration other than a numeric `status`, so its message is withheld.
    it.each([
        ['`statusCode` 409', Object.assign(new Error('Record is locked by approval apv_7'), { statusCode: 409, code: 'RECORD_LOCKED' })],
        ['the validation shape (no status)', Object.assign(new Error('Validation failed: crm_lead.plan is required'), {
            code: 'VALIDATION_FAILED',
            fields: [{ field: 'plan', code: 'required', message: 'plan is required' }],
        })],
    ])('a 4xx refusal declared by %s: the body carries its reason, or the log line it points at is written', async (_label, thrown) => {
        const h = await mount(dir, { importer: async () => { throw thrown; } });
        const res = await h.install({ manifest: crm({ installModes: BOTH }), installMode: 'unmanaged' });
        expect(res.status, JSON.stringify(res.payload)).toBeGreaterThanOrEqual(400);
        expect(res.status).toBeLessThan(500);
        const warned = h.logger.warn.mock.calls.map((call: any[]) => String(call[0])).join('\n');
        if (res.payload.error.message.includes('the reason is in the server log')) {
            expect(warned).toContain(thrown.message);
        } else {
            expect(res.payload.error.message).toContain(thrown.message);
        }
    });

    it('a 4xx refusal whose reason reaches the body writes no log line', async () => {
        const refusal = Object.assign(new Error("Package 'com.example.crm' already has a writable copy."), { status: 409, code: 'RESOURCE_CONFLICT' });
        const h = await mount(dir, { importer: async () => { throw refusal; } });
        const res = await h.install({ manifest: crm({ installModes: BOTH }), installMode: 'unmanaged' });
        expect(res.status).toBe(409);
        expect(res.payload.error.message).toBe(refusal.message);
        expect(h.logger.warn.mock.calls.map((call: any[]) => String(call[0])).join('\n')).not.toContain(refusal.message);
    });

    it('a runtime whose protocol has no copy-once import answers 503 SERVICE_UNAVAILABLE — never a managed install instead', async () => {
        const h = await mount(dir, { importer: null });
        const res = await h.install({ manifest: crm({ installModes: BOTH }), installMode: 'unmanaged' });
        expect(res.status).toBe(503);
        expect(res.payload.error.code).toBe('SERVICE_UNAVAILABLE');
        expect(h.register).not.toHaveBeenCalled();
        expect(h.ledgerHas('com.example.crm')).toBe(false);
    });
});

describe('install-local — a managed install never takes over an unmanaged copy (both sources)', () => {
    const copyHeld: RegistryState = {
        owners: { crm: ['com.example.crm-copy'] },
        packages: { 'com.example.crm-copy': { manifest: { id: 'com.example.crm-copy', namespace: 'crm' } } },
    };

    it('inline: 409 RESOURCE_CONFLICT naming the base, before any write', async () => {
        const h = await mount(dir, { registry: copyHeld });
        const res = await h.install({ manifest: crm({ installModes: BOTH }) });
        expect(res.status).toBe(409);
        expect(res.payload.error.code).toBe('RESOURCE_CONFLICT');
        expect(res.payload.error.details).toEqual({ namespace: 'crm', base: 'com.example.crm-copy' });
        expect(res.payload.error.message).toContain("'com.example.crm-copy'");
        expect(h.register).not.toHaveBeenCalled();
        expect(h.syncSchemas).not.toHaveBeenCalled();
        expect(h.ledgerHas('com.example.crm')).toBe(false);
    });

    it('cloud-fetched (the lenient branch): the same refusal, before the lenient register and its ledger entry', async () => {
        serveSnapshot(crm({ version: '4.0.1', installModes: BOTH }));
        const h = await mount(dir, { controlPlaneUrl: 'http://cloud.test', registry: copyHeld });
        const res = await h.install({ packageId: 'com.example.crm' });
        expect(res.status).toBe(409);
        expect(res.payload.error.code).toBe('RESOURCE_CONFLICT');
        expect(res.payload.error.details.base).toBe('com.example.crm-copy');
        expect(h.register).not.toHaveBeenCalled();
        expect(h.ledgerHas('com.example.crm')).toBe(false);
    });

    it('reads the namespace the package derives from its id when it declares none', async () => {
        const h = await mount(dir, { registry: copyHeld });
        const { namespace: _ns, ...undeclared } = crm();
        const res = await h.install({ manifest: undeclared });
        expect(res.status).toBe(409);
        expect(res.payload.error.details).toEqual({ namespace: 'crm', base: 'com.example.crm-copy' });
    });

    it('CONTROL: a namespace held by a CODE package is not this refusal\'s — the install proceeds to its own steps', async () => {
        const h = await mount(dir, {
            registry: {
                owners: { crm: ['com.example.other'] },
                packages: { 'com.example.other': { manifest: { id: 'com.example.other', namespace: 'crm' } } },
                codePackages: ['com.example.other'],
            },
        });
        const res = await h.install({ manifest: crm() });
        expect(res.payload?.error?.code).not.toBe('RESOURCE_CONFLICT');
        expect(h.register).toHaveBeenCalledTimes(1);
    });
});

describe('[#23914] a truncated install body is refused, and nothing is written', () => {
    it('a declared JSON body that does not parse → 400 INVALID_REQUEST naming the parse failure, zero writes', async () => {
        const m = await mount(dir);
        const sent = '{"packageId": "com.example.crm", "installMode": "unmanaged"';
        const res = await m.installSent('application/json', sent);
        expect(res.status).toBe(400);
        expect(res.payload).toEqual({
            success: false,
            error: { code: 'INVALID_REQUEST', message: expect.stringMatching(/parsed as JSON/) },
        });
        expect(res.payload.error.message).not.toContain(sent);
        expect(m.register).not.toHaveBeenCalled();
        expect(m.syncSchemas).not.toHaveBeenCalled();
        expect(m.importUnmanagedPackage).not.toHaveBeenCalled();
        expect(m.ledgerHas('com.example.crm')).toBe(false);
    });

    it('CONTROL — an empty JSON body is still no body: the door answers what it answered for {}', async () => {
        const m = await mount(dir);
        const empty = await m.installSent('application/json', '');
        const none = await m.install({});
        expect(empty.status).toBe(none.status);
        expect(empty.payload).toEqual(none.payload);
    });
});

describe('install-local — `targetNamespace` renames an unmanaged copy, and only an unmanaged one (#30794)', () => {
    /** The import as it answers a renamed copy: the request's namespace, and the source's beside it. */
    const renamingImporter = async (request: any) => ({
        sourcePackageId: request.manifest.id,
        sourceVersion: request.manifest.version,
        targetPackageId: `${request.manifest.id}-copy`,
        namespace: request.targetNamespace ?? request.manifest.namespace,
        ...(request.targetNamespace !== undefined ? { sourceNamespace: request.manifest.namespace } : {}),
        copiedCount: 1,
        copied: [{ type: 'object', name: `${request.targetNamespace ?? request.manifest.namespace}_lead` }],
        strippedLocks: [],
    });

    it('hands `targetNamespace` to the import, and records the source namespace beside `installedFrom`', async () => {
        const h = await mount(dir, { importer: renamingImporter });
        const res = await h.install({ manifest: crm({ installModes: BOTH }), installMode: 'unmanaged', targetNamespace: 'acme' });
        expect(res.status, JSON.stringify(res.payload)).toBe(200);

        expect(h.importUnmanagedPackage).toHaveBeenCalledTimes(1);
        expect(h.importUnmanagedPackage!.mock.calls[0]![0]).toMatchObject({ targetNamespace: 'acme', actor: INSTALLER });
        // The mapping the rename applied: `installedFrom.namespace` → `namespace`.
        expect(res.payload.data).toMatchObject({
            installMode: 'unmanaged',
            namespace: 'acme',
            installedFrom: { packageId: 'com.example.crm', version: '4.0.0', namespace: 'crm' },
            copied: [{ type: 'object', name: 'acme_lead' }],
        });
        const info = h.logger.info.mock.calls.map((call: any[]) => String(call[0])).join('\n');
        expect(info).toContain("(namespace 'acme', renamed from 'crm')");
    });

    it('without it the import is asked as before, and `installedFrom` carries no namespace — the key set unchanged', async () => {
        const h = await mount(dir, { importer: renamingImporter });
        const res = await h.install({ manifest: crm({ installModes: BOTH }), installMode: 'unmanaged' });
        expect(res.status).toBe(200);
        expect(h.importUnmanagedPackage!.mock.calls[0]![0]).not.toHaveProperty('targetNamespace');
        expect(res.payload.data.installedFrom).toEqual({ packageId: 'com.example.crm', version: '4.0.0' });
    });

    for (const installMode of [undefined, 'managed'] as const) {
        it(`beside a ${installMode ?? 'default (managed)'} install: 400 INVALID_REQUEST — a managed install is never renamed; nothing fetched or written`, async () => {
            const h = await mount(dir, { importer: renamingImporter });
            const fetchSpy = vi.fn();
            vi.stubGlobal('fetch', fetchSpy);
            const res = await h.install({
                manifest: crm({ installModes: BOTH }),
                ...(installMode ? { installMode } : {}),
                targetNamespace: 'acme',
            });
            expect(res.status).toBe(400);
            expect(res.payload.error.code).toBe('INVALID_REQUEST');
            expect(res.payload.error.message).toContain('a managed install is never renamed');
            expect(fetchSpy).not.toHaveBeenCalled();
            expect(h.importUnmanagedPackage).not.toHaveBeenCalled();
            expect(h.register).not.toHaveBeenCalled();
            expect(h.syncSchemas).not.toHaveBeenCalled();
            expect(h.ledgerHas('com.example.crm')).toBe(false);
        });
    }
});

describe('install-local — the import\'s own `targetNamespace` refusal, as the door answers it (#30794)', () => {
    // The REAL copy-once import, not a double: the refusal is judged by its
    // plan before the engine is asked anything, so an empty engine suffices.
    const realImporter = () => {
        const protocol = new ObjectStackProtocolImplementation({ registry: {} } as any, () => new Map()) as any;
        return (request: any) => protocol.importUnmanagedPackage(request);
    };

    for (const [label, targetNamespace, sentence] of [
        ['a value the namespace declaration refuses', 'Acme', "Invalid package namespace 'Acme' on `targetNamespace`"],
        ['a platform-reserved namespace', 'sys', "`targetNamespace` 'sys' is a platform-reserved namespace"],
    ] as const) {
        it(`${label}: 400 INVALID_REQUEST, the reason in the body and \`details.targetNamespace\`; nothing written`, async () => {
            const h = await mount(dir, { importer: realImporter() });
            const res = await h.install({ manifest: crm({ installModes: BOTH }), installMode: 'unmanaged', targetNamespace });
            expect(res.status, JSON.stringify(res.payload)).toBe(400);
            expect(res.payload.error.code).toBe('INVALID_REQUEST');
            expect(res.payload.error.message).toContain(sentence);
            expect(res.payload.error.message).not.toContain('the reason is in the server log');
            expect(res.payload.error.details).toEqual({ targetNamespace });
            expect(h.register).not.toHaveBeenCalled();
            expect(h.ledgerHas('com.example.crm')).toBe(false);
        });
    }
});

describe('install-local — Q6 after a RENAMED copy: the managed install is admitted; after an unrenamed one, refused (#30794)', () => {
    // The ruling (record 6709037798, Q6 = B): a copy renamed into a namespace
    // of its own does not hold the source namespace, so a later managed
    // install of the same source package is not refused. A copy that kept the
    // source namespace still holds it, and Q6 (step 1f) refuses as written.
    const renamedCopyHeld: RegistryState = {
        owners: { acme: ['com.example.crm-copy'] },
        packages: { 'com.example.crm-copy': { manifest: { id: 'com.example.crm-copy', namespace: 'acme' } } },
    };
    const unrenamedCopyHeld: RegistryState = {
        owners: { crm: ['com.example.crm-copy'] },
        packages: { 'com.example.crm-copy': { manifest: { id: 'com.example.crm-copy', namespace: 'crm' } } },
    };

    it('beside a copy renamed to `acme`: the managed install of `com.example.crm` proceeds to its own steps', async () => {
        const h = await mount(dir, { registry: renamedCopyHeld });
        const res = await h.install({ manifest: crm({ installModes: BOTH }) });
        expect(res.payload?.error?.code, JSON.stringify(res.payload)).not.toBe('RESOURCE_CONFLICT');
        expect(h.register).toHaveBeenCalledTimes(1);
    });

    it('TWIN: beside a copy that kept `crm`, the same install is refused 409 RESOURCE_CONFLICT, before any write', async () => {
        const h = await mount(dir, { registry: unrenamedCopyHeld });
        const res = await h.install({ manifest: crm({ installModes: BOTH }) });
        expect(res.status).toBe(409);
        expect(res.payload.error.code).toBe('RESOURCE_CONFLICT');
        expect(res.payload.error.details).toEqual({ namespace: 'crm', base: 'com.example.crm-copy' });
        expect(h.register).not.toHaveBeenCalled();
        expect(h.ledgerHas('com.example.crm')).toBe(false);
    });
});

describe('install-local — an unmanaged copy\'s sample data, asked for with `seedSampleData` (#30808)', () => {
    type Row = Record<string, unknown> & { id: string };
    /** The audit/ownership columns every user-authored object carries. */
    const OWNED = { owner_id: { type: 'lookup', reference: 'sys_user' }, created_by: { type: 'lookup', reference: 'sys_user' } };
    /** Account ← contact, the contact naming its account by the account's natural key; listed child first. */
    const seededCrm = (extra: Record<string, unknown> = {}) => crm({
        installModes: BOTH,
        objects: [
            { name: 'crm_account', label: 'Account', fields: { name: { type: 'text' }, ...OWNED } },
            { name: 'crm_contact', label: 'Contact', fields: { email: { type: 'text' }, account: { type: 'lookup', reference: 'crm_account' }, ...OWNED } },
        ],
        data: [
            { object: 'crm_contact', externalId: 'email', records: [{ email: 'ada@acme.test', account: 'Acme' }] },
            { object: 'crm_account', externalId: 'name', records: [{ name: 'Acme' }, { name: 'Globex' }] },
        ],
        ...extra,
    });

    /**
     * The door over an in-memory data engine the REAL `SeedLoaderService`
     * writes through, and a protocol double standing in for the import: it
     * registers the copied objects, writes each dataset the door asks for as
     * a `seed` item of the new base (the verb's own pins live in
     * `@objectstack/metadata-protocol`'s `package-unmanaged-install.test.ts`),
     * (a `sys_metadata` row of the base, as the store holds it), and serves
     * each back through the by-name `getMetaItem`. `tables` outlives a mount,
     * so a second mount is a restart over the same database. `packageRows`
     * stands in for the `package` service's `sys_packages` rows (`get`), the
     * import minting each new base's `created_at`; `packageStore: false`
     * mounts a runtime with no `package` service. `storeFault(kind)` makes the
     * next `get` meet a fault the way `service-package`'s does: an ordinary
     * driver error (a lock timeout, a dropped connection) is caught, logged and
     * answered `null`; only the seam-unreadable refusal escapes, as a 503.
     */
    function world(opts: {
        packageStore?: boolean; grantless?: boolean;
        /** [#31530] A passing store fault armed when the import returns: the next store `get` meets it. */
        faultAfterImport?: 'ordinary' | 'seam';
        /** [#31530] The import's write names no stored row (a package service that states no stamp). */
        noBaseInstance?: boolean;
        /**
         * [#40004] The `manifest` service registers the door's `sys_unmanaged_copy` on this engine, so the copy record
         * is the world's table: every plugin booted over this world (a restart, another replica) reads the same rows.
         */
        copyTable?: boolean;
    } = {}) {
        const tables: Record<string, Row[]> = {};
        const objects = new Map<string, any>();
        const packages = new Map<string, { manifest: Record<string, unknown> }>();
        const packageRows = new Map<string, { version: string; created_at: string }>();
        let stamp = 0;
        let fault: 'ordinary' | 'seam' | undefined;
        const seamRefusal = Object.assign(
            new Error('The package store cannot answer: its query seam ran no SELECT.'), { code: 'SERVICE_UNAVAILABLE', status: 503 },
        );
        const packageGet = vi.fn(async (id: string, version = 'latest') => {
            try {
                if (fault !== undefined) {
                    const kind = fault;
                    fault = undefined;
                    throw kind === 'seam' ? seamRefusal : new Error('SQLITE_BUSY: database is locked');
                }
                const row = packageRows.get(id);
                if (!row || (version !== 'latest' && row.version !== version)) return null;
                return { id, ...row };
            } catch (err) {
                if (err === seamRefusal) throw err;
                return null;
            }
        });
        /** Arm a fault for the next store `get`; `undefined` disarms one that was never met (a passing fault). */
        const storeFault = (kind: 'ordinary' | 'seam' | undefined) => { fault = kind; };
        const writes: string[] = [];
        let nextId = 0;
        const known = (object: string) => {
            if (!objects.has(object)) throw new Error(`Object '${object}' not found`);
            return (tables[object] ??= []);
        };
        // The platform tables the loader probes (`sys_organization`, the landed-key
        // ledger) hold no row here, `sys_metadata` holds the seed receipt; every
        // other unknown object is refused.
        // The engine's only inserts here are the loads' own, and this world has no
        // organization, so the loader keeps no record: the double answers for it.
        const loaded = new Set<unknown>();
        const readable = (object: string) => (object.startsWith('sys_') && !objects.has(object) ? (tables[object] ?? []) : known(object));
        const seedRows = () => (tables.sys_metadata ?? []).filter((row) => row.type === 'seed');
        const matches = (row: Row, where: Record<string, unknown>) => Object.entries(where).every(([k, v]) => {
            if (k.startsWith('$')) throw new Error(`engine double: combinator '${k}' is not implemented`);
            if (v === null) return row[k] == null;
            if (v && typeof v === 'object') {
                const ops = Object.keys(v);
                if (ops.length !== 1 || ops[0] !== '$in') throw new Error(`engine double: operator(s) ${ops.join(', ')} not implemented`);
                return ((v as { $in: unknown[] }).$in).includes(row[k]);
            }
            return row[k] === v;
        });
        const engine: any = {
            syncSchemas: vi.fn(async () => undefined),
            manifests: new Map(),
            getSchema: (name: string) => objects.get(name),
            registry: {
                getAllPackages: () => [],
                getNamespaceOwners: () => [],
                getPackage: (id: string) => packages.get(id),
                getObject: (name: string) => (SEED_HISTORY_OBJECTS.includes(name) ? { name } : objects.get(name)),
            },
            async find(object: string, query?: any): Promise<unknown[]> {
                const history = seedLoadHistory(object, query, tables, (row) => loaded.has(row.id));
                if (history) return history;
                const rows = readable(object).filter((row) => matches(row, query?.where ?? {}));
                return (typeof query?.limit === 'number' ? rows.slice(0, query.limit) : rows).map((row) => ({ ...row }));
            },
            // One record, or the batch the loader inserts a dataset in.
            async insert(object: string, record: Record<string, unknown> | Record<string, unknown>[]): Promise<Row | Row[]> {
                const one = (r: Record<string, unknown>) => {
                    const row = { ...r, id: `r${++nextId}` } as Row;
                    loaded.add(row.id);
                    known(object).push(row);
                    writes.push(`insert ${object}`);
                    return { ...row };
                };
                return Array.isArray(record) ? record.map(one) : one(record);
            },
            async update(object: string, data: Record<string, unknown>, options: any) {
                assertEngineUpdateDispatch(data, options);
                let n = 0;
                // [#40004] An id in the payload names the one row, as the real engine reads it.
                const where = options?.where ?? (data.id !== undefined ? { id: data.id } : {});
                for (const row of known(object)) {
                    if (!matches(row, where)) continue;
                    Object.assign(row, data);
                    n += 1;
                }
                return n;
            },
            async delete(object: string, options?: any): Promise<boolean> {
                assertEngineDeleteDispatch(options);
                const id = String(options?.where?.id ?? '');
                const table = known(object);
                const at = table.findIndex((r) => r.id === id);
                if (at < 0) return false;
                table.splice(at, 1);
                writes.push(`delete ${object}`);
                return true;
            },
        };
        const importUnmanagedPackage = vi.fn(async (request: any) => {
            const source = request.manifest;
            const targetPackageId = `${source.id}-copy`;
            if (packages.has(targetPackageId)) {
                throw Object.assign(new Error(`Package '${targetPackageId}' already exists.`), {
                    code: 'RESOURCE_CONFLICT', status: 409, details: { targetPackageId },
                });
            }
            packages.set(targetPackageId, { manifest: { id: targetPackageId, namespace: source.namespace } });
            const baseRow = { version: '1.0.0', created_at: `2026-11-08 07:00:${String(++stamp).padStart(2, '0')}` };
            packageRows.set(targetPackageId, baseRow);
            const copied: Array<{ type: string; name: string }> = [];
            for (const o of source.objects ?? []) {
                objects.set(o.name, o);
                copied.push({ type: 'object', name: o.name });
            }
            if (request.seedData === true) {
                for (const d of source.data ?? []) {
                    const name = `${d.object}_seed`;
                    (tables.sys_metadata ??= []).push({
                        id: `m${++nextId}`, type: 'seed', name, package_id: targetPackageId, state: 'active', metadata: { ...d },
                    } as Row);
                    copied.push({ type: 'seed', name });
                }
            }
            if (opts.faultAfterImport !== undefined) fault = opts.faultAfterImport;
            return {
                sourcePackageId: source.id, targetPackageId, namespace: source.namespace, copiedCount: copied.length, copied, strippedLocks: [],
                // [#31530] The base row as the import's own write answered it; none with no package service.
                ...(opts.packageStore === false || opts.noBaseInstance ? {} : { baseInstance: { version: baseRow.version, createdAt: baseRow.created_at } }),
            };
        });
        // [#31425] The metadata service's object read the seed run's dependency graph asks; a spy, so a case can make one load throw.
        const metadataGetObject = vi.fn(async (name: string) => objects.get(name));
        const cleanups = new Map<string, (args: { packageId: string }) => Promise<{ success: boolean; removed: number; error?: string }>>();
        // [#30964] The `audit` slot's package lifecycle writer, as the door reaches it.
        const auditEvents: any[] = [];
        const getMetaItem = vi.fn(async ({ type, name, packageId }: { type: string; name: string; packageId?: string }) => {
            const row: any = (tables.sys_metadata ?? []).find((r) => r.type === type && r.name === name && (!packageId || r.package_id === packageId));
            if (!row) throw Object.assign(new Error(`${type} '${name}' not found`), { code: 'NOT_FOUND', status: 404 });
            return { type, name, item: { ...row.metadata, _packageId: row.package_id }, lock: 'none', editable: true };
        });

        // [#30964] `grantless`: the same signed-in person holding no permission
        // set, so no install capability (`manage_metadata`). The wrapped engine is kept (the
        // security catalog is bound to it); only its grant read answers empty.
        function grantsOf<T extends { find: (object: string, options?: unknown) => Promise<unknown> }>(objectql: T): T {
            if (!opts.grantless) return objectql;
            const find = objectql.find;
            objectql.find = async (object: string, options?: unknown) => (object === 'sys_user_permission_set' ? [] : find(object, options));
            return objectql;
        }

        async function boot(storageDir: string = dir) {
            const routes = new Map<string, Handler>();
            const rawApp = {
                get: (p: string, h: Handler) => routes.set(`GET ${p}`, h),
                post: (p: string, h: Handler) => routes.set(`POST ${p}`, h),
                delete: (p: string, h: Handler) => routes.set(`DELETE ${p}`, h),
            };
            const hooks = new Map<string, any>();
            const register = vi.fn(async (registered?: { objects?: Array<{ name: string }> }) => {
                // [#40004] The door's own object, on a world that keeps it; nothing else is registered here.
                for (const o of registered?.objects ?? []) if (opts.copyTable && o.name === 'sys_unmanaged_copy') objects.set(o.name, o);
            });
            const services: Record<string, any> = {
                manifest: { register },
                auth: installerAuthService(INSTALLER),
                objectql: grantsOf(withInstallerGrants(engine, INSTALLER)),
                metadata: { getObject: metadataGetObject },
                protocol: {
                    importUnmanagedPackage, getMetaItem,
                    registerUninstallCleanup: (name: string, cleanup: any) => { cleanups.set(name, cleanup); },
                },
                ...(opts.packageStore === false ? {} : { package: { get: packageGet } }),
                audit: { recordPackageLifecycleEvent: async (event: unknown) => { auditEvents.push(event); } },
            };
            const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
            const ctx = {
                hook: (e: string, h: any) => hooks.set(e, h),
                getService: (name: string) => {
                    if (name === 'http-server') return { getRawApp: () => rawApp };
                    const svc = services[name];
                    if (svc === undefined) throw new Error(`no ${name}`);
                    return svc;
                },
                registerService: (name: string, svc: unknown) => { services[name] = svc; },
                logger,
            };
            const plugin = new MarketplaceInstallLocalPlugin({ controlPlaneUrl: 'off', storageDir });
            await plugin.init(ctx as any);
            await plugin.start(ctx as any);
            await hooks.get('kernel:ready')?.();
            register.mockClear();
            const purgeC = (manifestId: string) => ({ ...makeC(undefined), req: { ...makeC(undefined).req, param: (k: string) => (k === 'manifestId' ? manifestId : undefined) } });
            return {
                install: (body: unknown) => routes.get(`POST ${ROUTE}`)!(makeC(body)),
                purge: (manifestId: string) => routes.get(`POST ${ROUTE}/:manifestId/purge-sample-data`)!(purgeC(manifestId)),
                reseed: (manifestId: string) => routes.get(`POST ${ROUTE}/:manifestId/reseed-sample-data`)!(purgeC(manifestId)),
                count: (manifestId: string) => routes.get(`GET ${ROUTE}/:manifestId/sample-data`)!(purgeC(manifestId)),
                register,
                logger,
                /** [#30964] The in-process door init() registered. */
                door: services['marketplace-install-local'] as {
                    install(r: Request): Promise<Response>;
                    heldUnmanagedCopyOf?(sourcePackageId: string): Promise<{ baseId: string } | null>;
                } | undefined,
            };
        }
        return { tables, writes, seedRows, packages, packageRows, packageGet, storeFault, auditEvents, importUnmanagedPackage, getMetaItem, metadataGetObject, cleanups, boot };
    }

    it('off by default: the import is not asked for the sample data, no row lands, and the answer says it was skipped', async () => {
        const w = world();
        const h = await w.boot();
        const res = await h.install({ manifest: seededCrm(), installMode: 'unmanaged' });
        expect(res.status, JSON.stringify(res.payload)).toBe(200);
        expect(w.importUnmanagedPackage.mock.calls[0]![0]).not.toHaveProperty('seedData');
        expect(res.payload.data.seeded).toEqual({
            mode: 'skipped',
            reason: 'an unmanaged install copies metadata, not data: the package\'s sample data was not loaded',
        });
        expect(w.seedRows()).toEqual([]);
        expect(w.writes).toEqual([]);
    });

    it('asked for: the rows land from the stored seed items, owned by the installer, the lookup resolved in load order', async () => {
        const w = world();
        const h = await w.boot();
        const res = await h.install({ manifest: seededCrm(), installMode: 'unmanaged', seedSampleData: true });
        expect(res.status, JSON.stringify(res.payload)).toBe(200);
        expect(w.importUnmanagedPackage.mock.calls[0]![0]).toMatchObject({ seedData: true, actor: INSTALLER });
        expect(res.payload.data.seeded).toEqual({ mode: 'inline', inserted: 3, updated: 0, skipped: 0, errors: 0 });
        const acme = w.tables.crm_account!.find((r) => r.name === 'Acme')!;
        expect(w.tables.crm_account!.map((r) => r.name).sort()).toEqual(['Acme', 'Globex']);
        // The contact's `account: 'Acme'` is the parent row's id: the account dataset loaded first.
        expect(w.tables.crm_contact).toEqual([expect.objectContaining({ email: 'ada@acme.test', account: acme.id })]);
        for (const row of [...w.tables.crm_account!, ...w.tables.crm_contact!]) {
            expect({ owner_id: row.owner_id, created_by: row.created_by }).toEqual({ owner_id: INSTALLER, created_by: INSTALLER });
        }
        // Nothing is ledgered or registered under the package's id.
        expect(h.register).not.toHaveBeenCalled();
        expect(new LocalManifestSource(dir).read('com.example.crm').entry).toBeNull();
    });

    it('the purge of the copy\'s base deletes exactly the sample rows; a row the customer wrote in a seeded object stays', async () => {
        const w = world();
        const h = await w.boot();
        await h.install({ manifest: seededCrm(), installMode: 'unmanaged', seedSampleData: true });
        w.tables.crm_account!.push({ id: 'u1', name: 'Initech', owner_id: INSTALLER });
        const res = await h.purge('com.example.crm-copy');
        expect(res.status, JSON.stringify(res.payload)).toBe(200);
        expect(res.payload).toEqual({
            success: true,
            data: { manifestId: 'com.example.crm-copy', deleted: 3, skipped: 0, errors: 0, withSampleData: false },
        });
        expect(w.tables.crm_account!.map((r) => r.id)).toEqual(['u1']);
        expect(w.tables.crm_contact).toEqual([]);
        // The receipt stays: a second purge finds nothing left to delete.
        const again = await h.purge('com.example.crm-copy');
        expect(again.payload.data).toMatchObject({ deleted: 0, skipped: 3, errors: 0 });
    });

    it('a restart after the copy, and after the purge, re-inserts nothing', async () => {
        const w = world();
        const first = await w.boot();
        await first.install({ manifest: seededCrm(), installMode: 'unmanaged', seedSampleData: true });
        const loaded = w.writes.length;
        await w.boot();
        expect(w.writes.length).toBe(loaded);
        const third = await w.boot();
        await third.purge('com.example.crm-copy');
        const purged = w.writes.length;
        await w.boot();
        expect(w.writes.length).toBe(purged);
        expect(w.tables.crm_account).toEqual([]);
    });

    it('a re-run is refused 409 by the import before anything is loaded again', async () => {
        const w = world();
        const h = await w.boot();
        await h.install({ manifest: seededCrm(), installMode: 'unmanaged', seedSampleData: true });
        const before = w.writes.length;
        const res = await h.install({ manifest: seededCrm(), installMode: 'unmanaged', seedSampleData: true });
        expect(res.status).toBe(409);
        expect(res.payload.error.code).toBe('RESOURCE_CONFLICT');
        expect(w.writes.length).toBe(before);
    });

    it('`seedSampleData` that is not a boolean, or beside a managed install: 400 INVALID_REQUEST, nothing imported or registered', async () => {
        for (const body of [
            { manifest: seededCrm(), installMode: 'unmanaged', seedSampleData: 'yes' },
            { manifest: seededCrm(), seedSampleData: true },
            { manifest: seededCrm(), installMode: 'managed', seedSampleData: false },
        ]) {
            const w = world();
            const h = await w.boot();
            const res = await h.install(body);
            expect(res.status, JSON.stringify(body)).toBe(400);
            expect(res.payload.error.code).toBe('INVALID_REQUEST');
            expect(res.payload.error.message).toContain('seedSampleData');
            expect(w.importUnmanagedPackage).not.toHaveBeenCalled();
            expect(h.register).not.toHaveBeenCalled();
            expect(w.writes).toEqual([]);
        }
    });

    it('the purge of an id that is no installed base still answers 404; an unreadable receipt answers 503 and deletes nothing', async () => {
        const w = world();
        const h = await w.boot();
        expect((await h.purge('com.example.nothing')).status).toBe(404);
        await h.install({ manifest: seededCrm(), installMode: 'unmanaged', seedSampleData: true });
        w.getMetaItem.mockRejectedValueOnce(new Error('sys_metadata is unreachable'));
        const before = w.writes.length;
        const res = await h.purge('com.example.crm-copy');
        expect(res.status).toBe(503);
        expect(res.payload.error.code).toBe('SERVICE_UNAVAILABLE');
        expect(w.writes.length).toBe(before);
    });

    // ── [#30808] The door's record of the copies it made: the purge reaches those bases and no other ──

    const COPY_RECORD = () => join(dir, 'unmanaged-copies', 'com.example.crm-copy.json');

    it('a Studio-authored writable base with published seed items is refused at purge: 404, nothing deleted', async () => {
        const w = world();
        const h = await w.boot();
        // The copy registers the objects; its own rows are the customer's from here on.
        await h.install({ manifest: seededCrm(), installMode: 'unmanaged', seedSampleData: true });
        // A base the Studio authored: writable, installed, with a published `seed`
        // item whose records name rows that exist — everything the receipt read
        // would match, and no record of this door's.
        w.packages.set('com.example.studio', { manifest: { id: 'com.example.studio', namespace: 'studio' } });
        w.tables.sys_metadata!.push({
            id: 'studio-seed', type: 'seed', name: 'crm_account_seed', package_id: 'com.example.studio', state: 'active',
            metadata: { object: 'crm_account', externalId: 'name', records: [{ name: 'Acme' }] },
        } as Row);
        const before = w.writes.length;
        const rows = w.tables.crm_account!.length;
        const res = await h.purge('com.example.studio');
        expect(res.status, JSON.stringify(res.payload)).toBe(404);
        expect(res.payload.error.code).toBe('RESOURCE_NOT_FOUND');
        expect(w.writes.length).toBe(before);
        expect(w.tables.crm_account!.length).toBe(rows);
    });

    it('a copy made before the record existed is not reached: no record, 404, nothing deleted', async () => {
        const w = world();
        const h = await w.boot();
        await h.install({ manifest: seededCrm(), installMode: 'unmanaged', seedSampleData: true });
        expect(existsSync(COPY_RECORD())).toBe(true);
        rmSync(join(dir, 'unmanaged-copies'), { recursive: true, force: true });
        const before = w.writes.length;
        const rows = w.tables.crm_account!.length;
        const res = await h.purge('com.example.crm-copy');
        expect(res.status, JSON.stringify(res.payload)).toBe(404);
        expect(w.writes.length).toBe(before);
        expect(w.tables.crm_account!.length).toBe(rows);
    });

    it('the record sits beside the ledger, never read as an install entry; an unreadable record answers 503 and deletes nothing', async () => {
        const w = world();
        const h = await w.boot();
        await h.install({ manifest: seededCrm(), installMode: 'unmanaged', seedSampleData: true });
        expect(JSON.parse(readFileSync(COPY_RECORD(), 'utf8'))).toMatchObject({
            baseId: 'com.example.crm-copy', sourcePackageId: 'com.example.crm', seeded: true, copiedBy: INSTALLER,
            instance: { version: '1.0.0', createdAt: w.packageRows.get('com.example.crm-copy')!.created_at },
        });
        const listing = new LocalManifestSource(dir).list();
        expect([listing.entries, listing.skipped]).toEqual([[], []]);
        writeFileSync(COPY_RECORD(), '{ not json');
        const before = w.writes.length;
        const res = await h.purge('com.example.crm-copy');
        expect(res.status, JSON.stringify(res.payload)).toBe(503);
        expect(res.payload.error.code).toBe('SERVICE_UNAVAILABLE');
        // The local file to repair, not a store to wait for.
        expect(res.payload.error.message).toContain(`Repair ${COPY_RECORD()}`);
        expect(res.payload.error.message).not.toContain('Retry');
        expect(w.writes.length).toBe(before);
    });

    it('a removed base answers 404 before its record is read: an unreadable record of a base that is gone is not a 503', async () => {
        const w = world();
        const h = await w.boot();
        await h.install({ manifest: seededCrm(), installMode: 'unmanaged', seedSampleData: true });
        writeFileSync(COPY_RECORD(), '{ not json');
        w.packages.delete('com.example.crm-copy');
        const before = w.writes.length;
        const res = await h.purge('com.example.crm-copy');
        expect(res.status, JSON.stringify(res.payload)).toBe(404);
        expect(res.payload.error.code).toBe('RESOURCE_NOT_FOUND');
        expect(w.writes.length).toBe(before);
    });

    // ── [#40004] The record lives in the environment's database: a redeploy or another replica reads the same one ──

    /** A ledger directory of its own: a new container, or a replica that did not make the copy. */
    const freshDir = () => {
        const fresh = mkdtempSync(join(tmpdir(), 'mil-install-modes-replica-'));
        replicaDirs.push(fresh);
        return fresh;
    };
    const replicaDirs: string[] = [];
    afterEach(() => { for (const d of replicaDirs.splice(0)) rmSync(d, { recursive: true, force: true }); });

    it('[#40004] a new container or another replica, with an empty ledger directory, still holds the copy and its purge reaches that base alone', async () => {
        const w = world({ copyTable: true });
        const made = await w.boot();
        const res = await made.install({ manifest: seededCrm(), installMode: 'unmanaged', seedSampleData: true });
        expect(res.status, JSON.stringify(res.payload)).toBe(200);
        expect(res.payload.data).not.toHaveProperty('copyRecord');
        // The record is the database row, written in the act of the copy; nothing on this container's disk.
        expect(existsSync(join(dir, 'unmanaged-copies'))).toBe(false);
        expect(w.tables.sys_unmanaged_copy).toEqual([expect.objectContaining({
            base_id: 'com.example.crm-copy', source_package_id: 'com.example.crm', seeded: true, copied_by: INSTALLER,
            instance_version: '1.0.0', instance_created_at: w.packageRows.get('com.example.crm-copy')!.created_at,
        })]);

        const replica = await w.boot(freshDir());
        // The listing's read: installed as a copy.
        expect(await replica.door?.heldUnmanagedCopyOf?.('com.example.crm')).toMatchObject({ baseId: 'com.example.crm-copy' });
        // The count reaches the copy's rows.
        expect((await replica.count('com.example.crm-copy')).status).toBe(200);
        // A Studio base with seed items is still no copy of this door's.
        w.packages.set('com.example.studio', { manifest: { id: 'com.example.studio', namespace: 'studio' } });
        const before = w.writes.length;
        expect((await replica.purge('com.example.studio')).status).toBe(404);
        expect(w.writes.length).toBe(before);
        // The purge of the copy deletes its sample rows.
        const rows = w.tables.crm_account!.length;
        expect(rows).toBeGreaterThan(0);
        const purged = await replica.purge('com.example.crm-copy');
        expect(purged.status, JSON.stringify(purged.payload)).toBe(200);
        expect(w.tables.crm_account!.length).toBeLessThan(rows);
    });

    it('[#40004] CONTROL: on the new replica a later base under the copy\'s id is not the copy (instance tie): 404, listing shows none', async () => {
        const w = world({ copyTable: true });
        await (await w.boot()).install({ manifest: seededCrm(), installMode: 'unmanaged', seedSampleData: true });
        w.packageRows.set('com.example.crm-copy', { version: '1.0.0', created_at: '2026-11-08 09:59:59' });
        const replica = await w.boot(freshDir());
        expect(await replica.door?.heldUnmanagedCopyOf?.('com.example.crm')).toBeNull();
        const before = w.writes.length;
        expect((await replica.purge('com.example.crm-copy')).status).toBe(404);
        expect(w.writes.length).toBe(before);
    });

    it('[#40004] the uninstall cleanup removes the row, so no replica reads the copy afterwards', async () => {
        const w = world({ copyTable: true });
        await (await w.boot()).install({ manifest: seededCrm(), installMode: 'unmanaged', seedSampleData: true });
        const cleanup = w.cleanups.get('install-local:unmanaged-copy-record')!;
        expect(await cleanup({ packageId: 'com.example.crm-copy' })).toEqual({ success: true, removed: 1 });
        expect(w.tables.sys_unmanaged_copy).toEqual([]);
        const replica = await w.boot(freshDir());
        expect(await replica.door?.heldUnmanagedCopyOf?.('com.example.crm')).toBeNull();
        expect((await replica.purge('com.example.crm-copy')).status).toBe(404);
    });

    it('[#40004] a record a container wrote to disk before the table is moved into the table the first time it is read, then its file is removed', async () => {
        const w = world({ copyTable: true });
        await (await w.boot()).install({ manifest: seededCrm(), installMode: 'unmanaged', seedSampleData: true });
        const row = w.tables.sys_unmanaged_copy![0]!;
        // As the door before the table kept it: one JSON file under the ledger directory, no row.
        const legacy = {
            baseId: 'com.example.crm-copy', sourcePackageId: 'com.example.crm', seeded: true, copiedAt: String(row.copied_at),
            copiedBy: INSTALLER, instance: { version: '1.0.0', createdAt: w.packageRows.get('com.example.crm-copy')!.created_at },
        };
        w.tables.sys_unmanaged_copy!.splice(0);
        const old = freshDir();
        const file = join(old, 'unmanaged-copies', 'com.example.crm-copy.json');
        mkdirSync(join(old, 'unmanaged-copies'), { recursive: true });
        writeFileSync(file, JSON.stringify(legacy, null, 2) + '\n');

        // The listing's scan reads it, moves it, and removes the file.
        const upgraded = await w.boot(old);
        expect(await upgraded.door?.heldUnmanagedCopyOf?.('com.example.crm')).toMatchObject({ baseId: 'com.example.crm-copy' });
        expect(existsSync(file)).toBe(false);
        expect(w.tables.sys_unmanaged_copy).toEqual([expect.objectContaining({
            base_id: 'com.example.crm-copy', source_package_id: 'com.example.crm', seeded: true, copied_by: INSTALLER,
            instance_created_at: legacy.instance.createdAt,
        })]);
        // Another replica, with no file at all, reads the moved record.
        expect(await (await w.boot(freshDir())).door?.heldUnmanagedCopyOf?.('com.example.crm')).toMatchObject({ baseId: 'com.example.crm-copy' });

        // The purge's named read moves a file the same way.
        w.tables.sys_unmanaged_copy!.splice(0);
        writeFileSync(file, JSON.stringify(legacy, null, 2) + '\n');
        const purged = await (await w.boot(old)).purge('com.example.crm-copy');
        expect(purged.status, JSON.stringify(purged.payload)).toBe(200);
        expect(existsSync(file)).toBe(false);
        expect(w.tables.sys_unmanaged_copy).toHaveLength(1);
    });

    it('[#40004] a record file that does not read as one is not moved: it stays, and the purge still answers 503 naming it', async () => {
        const w = world({ copyTable: true });
        await (await w.boot()).install({ manifest: seededCrm(), installMode: 'unmanaged', seedSampleData: true });
        w.tables.sys_unmanaged_copy!.splice(0);
        const old = freshDir();
        const file = join(old, 'unmanaged-copies', 'com.example.crm-copy.json');
        mkdirSync(join(old, 'unmanaged-copies'), { recursive: true });
        writeFileSync(file, '{ not json');
        const before = w.writes.length;
        const res = await (await w.boot(old)).purge('com.example.crm-copy');
        expect(res.status, JSON.stringify(res.payload)).toBe(503);
        expect(res.payload.error.message).toContain(`Repair ${file}`);
        expect(existsSync(file)).toBe(true);
        expect(w.tables.sys_unmanaged_copy).toEqual([]);
        expect(w.writes.length).toBe(before);
    });

    it('[#40004] a table that cannot be read is a 503 that deletes nothing, never a 404 or a purge', async () => {
        const w = world({ copyTable: true });
        const h = await w.boot();
        await h.install({ manifest: seededCrm(), installMode: 'unmanaged', seedSampleData: true });
        const replica = await w.boot(freshDir());
        // Break the next read of the record table only.
        const tables = w.tables as Record<string, unknown>;
        const held = tables.sys_unmanaged_copy;
        Object.defineProperty(tables, 'sys_unmanaged_copy', { configurable: true, get: () => { throw new Error('database is locked'); } });
        const before = w.writes.length;
        const res = await replica.purge('com.example.crm-copy');
        Object.defineProperty(tables, 'sys_unmanaged_copy', { configurable: true, writable: true, value: held });
        expect(res.status, JSON.stringify(res.payload)).toBe(503);
        expect(res.payload.error.code).toBe('SERVICE_UNAVAILABLE');
        expect(res.payload.error.message).toContain('Retry');
        expect(w.writes.length).toBe(before);
    });

    it('[#40004] a copy whose record could not be written to the table is installed, and says the record was not kept: copyRecord.written false', async () => {
        const w = world({ copyTable: true });
        const h = await w.boot();
        const tables = w.tables as Record<string, unknown>;
        Object.defineProperty(tables, 'sys_unmanaged_copy', { configurable: true, get: () => { throw new Error('database is locked'); } });
        const res = await h.install({ manifest: seededCrm(), installMode: 'unmanaged', seedSampleData: true });
        Object.defineProperty(tables, 'sys_unmanaged_copy', { configurable: true, writable: true, value: [] });
        expect(res.status, JSON.stringify(res.payload)).toBe(200);
        expect(res.payload.data.targetPackageId).toBe('com.example.crm-copy');
        expect(res.payload.data.copyRecord).toMatchObject({ written: false });
        expect(res.payload.data.copyRecord.message).toContain('the environment database (sys_unmanaged_copy)');
        expect(h.logger.warn).toHaveBeenCalledWith(expect.stringContaining("the record of the unmanaged copy 'com.example.crm-copy' was not kept"));
        // Nothing was written to the disk in its place, and no replica reads a copy.
        expect(existsSync(join(dir, 'unmanaged-copies'))).toBe(false);
        expect(await (await w.boot(freshDir())).door?.heldUnmanagedCopyOf?.('com.example.crm')).toBeNull();
    });

    it('[#40004] the listing\'s read of a table that fails shows no copy and says so at warn', async () => {
        const w = world({ copyTable: true });
        await (await w.boot()).install({ manifest: seededCrm(), installMode: 'unmanaged', seedSampleData: true });
        const replica = await w.boot(freshDir());
        const tables = w.tables as Record<string, unknown>;
        const held = tables.sys_unmanaged_copy;
        Object.defineProperty(tables, 'sys_unmanaged_copy', { configurable: true, get: () => { throw new Error('database is locked'); } });
        const copy = await replica.door?.heldUnmanagedCopyOf?.('com.example.crm');
        Object.defineProperty(tables, 'sys_unmanaged_copy', { configurable: true, writable: true, value: held });
        expect(copy).toBeNull();
        expect(replica.logger.warn).toHaveBeenCalledWith(
            expect.stringContaining("the unmanaged-copy records of 'com.example.crm' could not be read from sys_unmanaged_copy"),
        );
        // CONTROL: the next read, with the table answering, shows it.
        expect(await replica.door?.heldUnmanagedCopyOf?.('com.example.crm')).toMatchObject({ baseId: 'com.example.crm-copy' });
    });

    it('[#40004] a data engine that refuses to register the object is said at error; no manifest service is said at info', async () => {
        const plugin = new MarketplaceInstallLocalPlugin({ controlPlaneUrl: 'off', storageDir: freshDir() });
        const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
        const services: Record<string, unknown> = { manifest: { register: () => { throw new Error('object refused'); } } };
        await plugin.init({
            getService: (name: string) => { if (!(name in services)) throw new Error(`no ${name}`); return services[name]; },
            registerService: (name: string, svc: unknown) => { services[name] = svc; },
            logger,
        } as never);
        expect(logger.error).toHaveBeenCalledTimes(1);
        expect(logger.error.mock.calls[0]![0]).toContain('refused to register sys_unmanaged_copy');
        expect(logger.error.mock.calls[0]![0]).not.toContain('object refused');
        // CONTROL: no manifest service at all is the runtime's own choice, said at info.
        const bare = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
        await new MarketplaceInstallLocalPlugin({ controlPlaneUrl: 'off', storageDir: freshDir() }).init({
            getService: (name: string) => { throw new Error(`no ${name}`); }, registerService: () => {}, logger: bare,
        } as never);
        expect(bare.error).not.toHaveBeenCalled();
        expect(bare.info).toHaveBeenCalledWith(expect.stringContaining('no manifest service to register sys_unmanaged_copy'));
    });

    // ── [#30808] The record is tied to the base instance, not only to its id ──

    it('a later base under the copy\'s id is not reached: its package-store row carries another created_at, 404, nothing deleted', async () => {
        const w = world();
        const h = await w.boot();
        await h.install({ manifest: seededCrm(), installMode: 'unmanaged', seedSampleData: true });
        // The copy's base goes without the cleanup running (no cleanup registry,
        // another replica, a failed removal) and a Studio duplicate takes its
        // id: same id, same version, a row of its own. The copy's seed items
        // and rows are still there, so only the instance tie refuses.
        expect(existsSync(COPY_RECORD())).toBe(true);
        w.packageRows.set('com.example.crm-copy', { version: '1.0.0', created_at: '2026-11-08 08:15:00' });
        const before = w.writes.length;
        const rows = w.tables.crm_account!.length;
        const res = await h.purge('com.example.crm-copy');
        expect(res.status, JSON.stringify(res.payload)).toBe(404);
        expect(res.payload.error.code).toBe('RESOURCE_NOT_FOUND');
        expect(w.writes.length).toBe(before);
        expect(w.tables.crm_account!.length).toBe(rows);
        expect(w.packageGet).toHaveBeenLastCalledWith('com.example.crm-copy', '1.0.0');
    });

    it('at purge: a gone row, or an ordinary store error the store answers null, fails closed (404); only the seam refusal is a 503', async () => {
        const w = world();
        const h = await w.boot();
        await h.install({ manifest: seededCrm(), installMode: 'unmanaged', seedSampleData: true });
        const before = w.writes.length;
        // An ordinary driver error: the store logs it and answers null, so the
        // door cannot tell it from a gone row — 404, nothing deleted.
        w.storeFault('ordinary');
        const passing = await h.purge('com.example.crm-copy');
        expect(passing.status, JSON.stringify(passing.payload)).toBe(404);
        expect(passing.payload.error.code).toBe('RESOURCE_NOT_FOUND');
        // The seam-unreadable refusal is the one fault that escapes the store: 503, no file named, no store text.
        w.storeFault('seam');
        const unread = await h.purge('com.example.crm-copy');
        expect(unread.status, JSON.stringify(unread.payload)).toBe(503);
        expect(unread.payload.error.message).not.toContain('Repair');
        expect(unread.payload.error.message).not.toContain('query seam');
        const row = w.packageRows.get('com.example.crm-copy')!;
        w.packageRows.delete('com.example.crm-copy');
        expect((await h.purge('com.example.crm-copy')).status).toBe(404);
        expect(w.writes.length).toBe(before);
        // The same row back: the copy is reached again.
        w.packageRows.set('com.example.crm-copy', row);
        const res = await h.purge('com.example.crm-copy');
        expect(res.status, JSON.stringify(res.payload)).toBe(200);
        expect(res.payload.data).toMatchObject({ deleted: 3, errors: 0 });
    });

    it('[#31530] a passing store fault right after the import still records the copy, tied to the row a later read answers, and the purge reaches it', async () => {
        for (const kind of ['ordinary', 'seam'] as const) {
            rmSync(join(dir, 'unmanaged-copies'), { recursive: true, force: true });
            const w = world({ faultAfterImport: kind });
            const h = await w.boot();
            const res = await h.install({ manifest: seededCrm(), installMode: 'unmanaged', seedSampleData: true });
            expect(res.status, `${kind}: ${JSON.stringify(res.payload)}`).toBe(200);
            expect(res.payload.data).not.toHaveProperty('copyRecord');
            // Nothing read the store at install: the fault is still armed. It passes.
            expect(w.packageGet).not.toHaveBeenCalled();
            w.storeFault(undefined);
            // The record is tied to exactly what a later store read answers for the row.
            const record = JSON.parse(readFileSync(COPY_RECORD(), 'utf8'));
            const row = await w.packageGet('com.example.crm-copy');
            expect(record.instance).toEqual({ version: row!.version, createdAt: row!.created_at });
            const purged = await h.purge('com.example.crm-copy');
            expect(purged.status, `${kind}: ${JSON.stringify(purged.payload)}`).toBe(200);
            expect(purged.payload.data).toMatchObject({ deleted: 3, errors: 0 });
        }
    });

    it('with no `package` service the record holds no instance and the purge reaches the copy by id alone (the stated residual)', async () => {
        const w = world({ packageStore: false });
        const h = await w.boot();
        const installed = await h.install({ manifest: seededCrm(), installMode: 'unmanaged', seedSampleData: true });
        expect(installed.payload.data).not.toHaveProperty('copyRecord');
        expect(JSON.parse(readFileSync(COPY_RECORD(), 'utf8'))).not.toHaveProperty('instance');
        const res = await h.purge('com.example.crm-copy');
        expect(res.status, JSON.stringify(res.payload)).toBe(200);
        expect(res.payload.data).toMatchObject({ deleted: 3, errors: 0 });
    });

    it('a record that is not kept is said in the install answer (`copyRecord`), and the copy is then out of the purge\'s reach', async () => {
        // The record cannot be written: its directory's name is taken by a file.
        {
            const w = world();
            const h = await w.boot();
            writeFileSync(join(dir, 'unmanaged-copies'), 'not a directory');
            const res = await h.install({ manifest: seededCrm(), installMode: 'unmanaged', seedSampleData: true });
            expect(res.status, JSON.stringify(res.payload)).toBe(200);
            expect(res.payload.data.seeded).toMatchObject({ mode: 'inline', inserted: 3 });
            expect(res.payload.data.copyRecord).toEqual({ written: false, message: expect.stringContaining('was not kept') });
            expect(res.payload.data.copyRecord.message).toContain(join(dir, 'unmanaged-copies'));
            expect((await h.purge('com.example.crm-copy')).status).toBe(404);
            rmSync(join(dir, 'unmanaged-copies'), { force: true });
        }
        // [#31530] The import names no stored row while a package service is
        // mounted (a service that states no stamp): no record is written, and
        // the copy stays unrecorded, failing closed (re-recording is #31425).
        {
            const w = world({ noBaseInstance: true });
            const h = await w.boot();
            const res = await h.install({ manifest: seededCrm(), installMode: 'unmanaged', seedSampleData: true });
            expect(res.status, JSON.stringify(res.payload)).toBe(200);
            expect(res.payload.data.copyRecord).toEqual({
                written: false, message: expect.stringContaining('the import did not answer with the new base\'s stored row'),
            });
            expect(existsSync(COPY_RECORD())).toBe(false);
            expect((await h.purge('com.example.crm-copy')).status).toBe(404);
            rmSync(join(dir, 'unmanaged-copies'), { recursive: true, force: true });
        }
        // A record that is kept adds no key to the answer.
        {
            const w = world();
            const h = await w.boot();
            rmSync(join(dir, 'unmanaged-copies'), { recursive: true, force: true });
            const res = await h.install({ manifest: seededCrm(), installMode: 'unmanaged', seedSampleData: true });
            expect(res.payload.data).not.toHaveProperty('copyRecord');
        }
    });

    it('a copy made without the sample data answers that no sample data was copied — not "declares no seed datasets"', async () => {
        const w = world();
        const h = await w.boot();
        await h.install({ manifest: seededCrm(), installMode: 'unmanaged' });
        const res = await h.purge('com.example.crm-copy');
        expect(res.status, JSON.stringify(res.payload)).toBe(400);
        expect(res.payload.error.code).toBe('NOTHING_TO_PURGE');
        expect(res.payload.error.message).toContain('No sample data was copied into \'com.example.crm-copy\'');
        expect(res.payload.error.message).not.toContain('declares no seed datasets');
    });

    it('uninstalling the copy removes its record through the protocol\'s uninstall cleanups; the purge then answers 404', async () => {
        const w = world();
        const h = await w.boot();
        await h.install({ manifest: seededCrm(), installMode: 'unmanaged', seedSampleData: true });
        const cleanup = w.cleanups.get('install-local:unmanaged-copy-record');
        expect(typeof cleanup).toBe('function');
        expect(await cleanup!({ packageId: 'com.example.crm-copy' })).toEqual({ success: true, removed: 1 });
        expect(existsSync(COPY_RECORD())).toBe(false);
        expect(await cleanup!({ packageId: 'com.example.crm-copy' })).toEqual({ success: true, removed: 0 });
        expect((await h.purge('com.example.crm-copy')).status).toBe(404);
    });

    // ── [#31425] Reseed and the count reach a recorded copy through the purge's receipt; a failed first load is retried there ──

    it('the reseed of a recorded copy puts the purged sample rows back from the receipt, owned by the reseeder; nothing is ledgered', async () => {
        const w = world();
        const h = await w.boot();
        await h.install({ manifest: seededCrm(), installMode: 'unmanaged', seedSampleData: true });
        await h.purge('com.example.crm-copy');
        expect(w.tables.crm_account).toEqual([]);

        const res = await h.reseed('com.example.crm-copy');

        expect(res.status, JSON.stringify(res.payload)).toBe(200);
        expect(res.payload).toEqual({
            success: true,
            data: { manifestId: 'com.example.crm-copy', inserted: 3, updated: 0, skipped: 0, errors: 0, withSampleData: true },
        });
        const acme = w.tables.crm_account!.find((r) => r.name === 'Acme')!;
        expect(w.tables.crm_account!.map((r) => r.name).sort()).toEqual(['Acme', 'Globex']);
        expect(w.tables.crm_contact).toEqual([expect.objectContaining({ email: 'ada@acme.test', account: acme.id })]);
        for (const row of [...w.tables.crm_account!, ...w.tables.crm_contact!]) {
            expect({ owner_id: row.owner_id, created_by: row.created_by }).toEqual({ owner_id: INSTALLER, created_by: INSTALLER });
        }
        // Idempotent: a second reseed over the intact baseline writes nothing and succeeds.
        const again = await h.reseed('com.example.crm-copy');
        expect(again.status, JSON.stringify(again.payload)).toBe(200);
        expect(again.payload.data).toMatchObject({ inserted: 0, skipped: 3, errors: 0 });
        expect(new LocalManifestSource(dir).list().entries).toEqual([]);
    });

    it('the count of a recorded copy is the purge\'s match: every sample row after the install, none after the purge', async () => {
        const w = world();
        const h = await w.boot();
        await h.install({ manifest: seededCrm(), installMode: 'unmanaged', seedSampleData: true });
        w.tables.crm_account!.push({ id: 'u1', name: 'Initech', owner_id: INSTALLER });

        const counted = await h.count('com.example.crm-copy');

        expect(counted.status, JSON.stringify(counted.payload)).toBe(200);
        expect(counted.payload).toEqual({ success: true, data: { manifestId: 'com.example.crm-copy', count: 3, unidentified: 0 } });
        await h.purge('com.example.crm-copy');
        expect((await h.count('com.example.crm-copy')).payload.data).toEqual({ manifestId: 'com.example.crm-copy', count: 0, unidentified: 0 });
    });

    it('a first load whose receipt could not be read (`seed-receipt-unread`) is retried by the reseed, from the stored receipt', async () => {
        const w = world();
        const h = await w.boot();
        w.getMetaItem.mockRejectedValueOnce(new Error('sys_metadata is unreachable'));
        const installed = await h.install({ manifest: seededCrm(), installMode: 'unmanaged', seedSampleData: true });
        expect(installed.payload.data.seeded).toMatchObject({ mode: 'skipped', reason: expect.stringContaining('seed-receipt-unread') });
        expect(w.tables.crm_account ?? []).toEqual([]);

        const res = await h.reseed('com.example.crm-copy');

        expect(res.status, JSON.stringify(res.payload)).toBe(200);
        expect(res.payload.data).toMatchObject({ inserted: 3, errors: 0 });
        expect(w.tables.crm_account!.map((r) => r.name).sort()).toEqual(['Acme', 'Globex']);
    });

    it('a first load that threw (`seed-error`) is retried by the reseed, from the stored receipt', async () => {
        const w = world();
        const h = await w.boot();
        w.metadataGetObject.mockRejectedValueOnce(new Error('the metadata service is restarting'));
        const installed = await h.install({ manifest: seededCrm(), installMode: 'unmanaged', seedSampleData: true });
        expect(installed.payload.data.seeded).toMatchObject({ mode: 'skipped', reason: expect.stringContaining('seed-error') });
        expect(w.tables.crm_account ?? []).toEqual([]);

        const res = await h.reseed('com.example.crm-copy');

        expect(res.status, JSON.stringify(res.payload)).toBe(200);
        expect(res.payload.data).toMatchObject({ inserted: 3, errors: 0 });
    });

    it('reseed and count reach no other base: a Studio base with published seed items, and an id that is no base, answer 404 and write nothing', async () => {
        const w = world();
        const h = await w.boot();
        await h.install({ manifest: seededCrm(), installMode: 'unmanaged', seedSampleData: true });
        await h.purge('com.example.crm-copy');
        w.packages.set('com.example.studio', { manifest: { id: 'com.example.studio', namespace: 'studio' } });
        w.tables.sys_metadata!.push({
            id: 'studio-seed', type: 'seed', name: 'crm_account_seed', package_id: 'com.example.studio', state: 'active',
            metadata: { object: 'crm_account', externalId: 'name', records: [{ name: 'Acme' }] },
        } as Row);
        const before = w.writes.length;
        for (const id of ['com.example.studio', 'com.example.nothing']) {
            for (const res of [await h.reseed(id), await h.count(id)]) {
                expect(res.status, `${id}: ${JSON.stringify(res.payload)}`).toBe(404);
                expect(res.payload.error.code).toBe('RESOURCE_NOT_FOUND');
            }
        }
        expect(w.writes.length).toBe(before);
    });

    it('a copy made without the sample data: the reseed says no sample data was copied (400), and the count is 0', async () => {
        const w = world();
        const h = await w.boot();
        await h.install({ manifest: seededCrm(), installMode: 'unmanaged' });
        const res = await h.reseed('com.example.crm-copy');
        expect(res.status, JSON.stringify(res.payload)).toBe(400);
        expect(res.payload.error.code).toBe('RESEED_SKIPPED');
        expect(res.payload.error.message).toContain('No sample data was copied into \'com.example.crm-copy\'');
        expect(w.writes).toEqual([]);
        expect((await h.count('com.example.crm-copy')).payload.data).toEqual({ manifestId: 'com.example.crm-copy', count: 0, unidentified: 0 });
    });

    it('an unreadable receipt is never read as "no sample data": the reseed and the count answer 503 and write nothing', async () => {
        const w = world();
        const h = await w.boot();
        await h.install({ manifest: seededCrm(), installMode: 'unmanaged', seedSampleData: true });
        await h.purge('com.example.crm-copy');
        const before = w.writes.length;
        for (const ask of [h.reseed, h.count]) {
            w.getMetaItem.mockRejectedValueOnce(new Error('sys_metadata is unreachable'));
            const res = await ask('com.example.crm-copy');
            expect(res.status, JSON.stringify(res.payload)).toBe(503);
            expect(res.payload.error.code).toBe('SERVICE_UNAVAILABLE');
            expect(res.payload.error.message).not.toContain('sys_metadata is unreachable');
        }
        expect(w.writes.length).toBe(before);
    });

    // ── [#30964, cloud#3624 ruling A「两边审计」] the environment's audit row of each copy, and the in-process door ──

    it('a copy that lands hands the audit slot one package_unmanaged_import event: the new base, its namespace, the count, success', async () => {
        const w = world();
        const h = await w.boot();
        const res = await h.install({ manifest: seededCrm(), installMode: 'unmanaged' });
        expect(res.status, JSON.stringify(res.payload)).toBe(200);
        expect(w.auditEvents).toEqual([{
            action: 'package_unmanaged_import',
            packageId: 'com.example.crm',
            version: res.payload.data.version,
            actor: INSTALLER,
            targetPackageId: 'com.example.crm-copy',
            namespace: res.payload.data.namespace,
            copiedCount: res.payload.data.copiedCount,
            outcome: 'success',
        }]);
    });

    it('a copy the import refuses hands it one failure event, with the answer\'s code and status and no message', async () => {
        const w = world();
        const h = await w.boot();
        await h.install({ manifest: seededCrm(), installMode: 'unmanaged' });
        w.auditEvents.length = 0;
        const res = await h.install({ manifest: seededCrm(), installMode: 'unmanaged' });
        expect(res.status).toBe(409);
        expect(w.auditEvents).toEqual([{
            action: 'package_unmanaged_import',
            packageId: 'com.example.crm',
            version: expect.any(String),
            actor: INSTALLER,
            targetPackageId: 'com.example.crm-copy',
            outcome: 'failure',
            errorCode: 'RESOURCE_CONFLICT',
            status: 409,
        }]);
    });

    it('an audit slot that throws changes no answer', async () => {
        const w = world();
        const h = await w.boot();
        const before = h.logger.error.mock.calls.length;
        w.auditEvents.push = () => { throw new Error('ledger offline'); };
        const res = await h.install({ manifest: seededCrm(), installMode: 'unmanaged' });
        expect(res.status, JSON.stringify(res.payload)).toBe(200);
        expect(h.logger.error.mock.calls.length).toBe(before + 1);
        expect(String(h.logger.error.mock.calls[h.logger.error.mock.calls.length - 1]?.[0])).toContain('package_unmanaged_import');
    });

    it('the in-process door (`marketplace-install-local`) is the same install door: same gates, same copy, same answer', async () => {
        const w = world();
        const h = await w.boot();
        expect(typeof h.door?.install).toBe('function');
        const request = new Request(`http://localhost${ROUTE}`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ manifest: seededCrm(), installMode: 'unmanaged', seedSampleData: true }),
        });
        const answer = await h.door!.install(request);
        const payload: any = await answer.json();
        expect(answer.status, JSON.stringify(payload)).toBe(200);
        expect(payload.data).toMatchObject({ installMode: 'unmanaged', targetPackageId: 'com.example.crm-copy' });
        expect(payload.data.seeded).toMatchObject({ mode: 'inline', inserted: 3 });
        expect(w.auditEvents).toHaveLength(1);
        // A malformed JSON body is refused as the route refuses it, never read as no body.
        const bad = await h.door!.install(new Request(`http://localhost${ROUTE}`, {
            method: 'POST', headers: { 'content-type': 'application/json' }, body: '{ nope',
        }));
        expect(bad.status).toBe(400);
    });

    it('the in-process door refuses a caller without the install capability as the route does: 403, no import, no audit event', async () => {
        const w = world({ grantless: true });
        const h = await w.boot();
        const answer = await h.door!.install(new Request(`http://localhost${ROUTE}`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ manifest: seededCrm(), installMode: 'unmanaged', seedSampleData: true }),
        }));
        const payload: any = await answer.json();
        expect(answer.status, JSON.stringify(payload)).toBe(403);
        expect(payload.error.code).toBe('FORBIDDEN');
        expect(payload.error.message).toContain('requires the `manage_metadata` capability');
        expect(w.importUnmanagedPackage).not.toHaveBeenCalled();
        expect(w.auditEvents).toEqual([]);
        // The installer's own copy through the same door is the case above.
    });
});

