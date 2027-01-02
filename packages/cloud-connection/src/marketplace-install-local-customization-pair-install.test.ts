// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0146 D2 / D3] install-local of a base's PAIRED CUSTOMIZATION PACKAGE
 * (`<base>.custom`, what `GET /packages/<base>.custom/export` writes), at the
 * plugin's own route, mounted through `start()` + `kernel:ready`.
 *
 * Registered as code, a pair served none of its overrides, listed none of
 * them and left the pair read-only, while the install answered success.
 * Pinned:
 *  - the items are written into the target's own pair: the ensure door, then
 *    one `saveMetaItem` per item in load order (`mode: 'publish'`, the pair as
 *    package, the installer as actor); nothing is registered, synced or
 *    ledgered, and the answer names the pair and every item written;
 *  - [#44074] the save door is asked about every item, in write order and with
 *    the file's items before it, before the first save: any refusal is
 *    answered with every refused item, and nothing is saved;
 *  - a save that still fails answers failure with the save's own code and
 *    status, naming the item, and what was written is put back; what was not
 *    is named. A pair the install created is deleted again in both cases;
 *  - a pair already read-only here — ledgered as code by an earlier install,
 *    withdrawn but still registered until a restart, or provided by code — is
 *    refused 409 before the ensure door is asked, each naming its way back;
 *  - the ensure door's refusal is relayed; a body with no item form, a pair
 *    manifest the ensure door would not write, a pair inside a multi-package
 *    artifact, and a runtime without the doors are refused before any write.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { PROTOCOL_MAJOR, PROTOCOL_VERSION } from '@objectstack/spec/kernel';
// The runtime binder the door's step 1d loads lazily — paid here, at module
// top, never inside a clocked `it` (`scripts/check-test-source-alias.mjs`).
import '@objectstack/runtime';
import { ObjectKernel, bindSecurityCatalogReader, securityCatalogReaderOf } from '@objectstack/core';
import { ObjectQLPlugin, SchemaRegistry, type ObjectQL } from '@objectstack/objectql';
import { ObjectStackProtocolImplementation, type MetaItemSavesUndo } from '@objectstack/metadata-protocol';
import { MarketplaceInstallLocalPlugin } from './marketplace-install-local-plugin.js';
import { installerAuthService, withInstallerGrants } from './install-local-principal.fixtures.js';
import { LocalManifestSource } from './local-manifest-source.js';
import { heldExtensionFieldsOf, planCustomizationPairInstall, replacedExtensionFields } from './marketplace-install-local-customization-pair.js';

/**
 * [#42515] The save door's judge, per case: the harness below stands fake
 * doors in for the protocol, which the real judge cannot run on. That the
 * judge answers what the save answers is pinned beside it
 * (`protocol-save-judge.test.ts`), and the two over one real server in
 * `organization-customization-export-reinstall.dogfood.test.ts`.
 *
 * [#44074] The saves that can be taken back stand in for the same reason:
 * the real ones are pinned in `protocol-undo-saves.test.ts`, and over a real
 * server in `customization-pair-refused-install-44074.dogfood.test.ts`.
 */
const { judge, undoable } = vi.hoisted(() => ({ judge: vi.fn(), undoable: vi.fn() }));
vi.mock('@objectstack/metadata-protocol', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@objectstack/metadata-protocol')>()),
    judgeMetaItemSave: judge,
    undoableMetaItemSaves: undoable,
}));

const ROUTE = '/api/v1/marketplace/install-local';
const INSTALLER = 'usr_installer';
const BASE = 'com.example.showcase';
const PAIR = `${BASE}.custom`;
const OVERRIDES = { package: BASE, basedOn: '0.1.0' };
/** [#40333] The organization customization package. */
const ORG = 'com.objectstack.organization-customization';
const ORG_NS = 'org_customization';

type Handler = (c: any) => Promise<any>;

function makeC(body: any, id?: string) {
    const json = vi.fn((payload: any, status?: number) => ({ payload, status: status ?? 200 }));
    const url = `http://localhost:3000${ROUTE}${id ? `/${id}` : ''}`;
    return {
        req: { url, raw: new Request(url), json: async () => body, param: (n: string) => (n === 'id' ? id : undefined) },
        json,
    };
}

/** What `GET /packages/com.example.showcase.custom/export` wrote: flat, as `os package install <file>` sends it. */
function exportedPair(extra: Record<string, unknown> = {}): Record<string, unknown> {
    return {
        dashboards: [{ name: 'showcase_chart_gallery', label: 'Gallery (ours)', overrides: OVERRIDES }],
        viewItems: [{ name: 'showcase_task.in_progress', label: 'In progress (ours)', overrides: OVERRIDES }],
        id: PAIR,
        name: 'ObjectStack Showcase (custom)',
        version: '0.1.0',
        namespace: 'showcase_custom',
        dependencies: { [BASE]: '^0' },
        ...extra,
    };
}

interface MountOptions {
    /** [#46731] The undo of what was written fails with this. */
    undoFails?: Error;
    /** [#46731] The protocol can edit a package's manifest. */
    editsManifests?: boolean;
    /** `ensureCustomizationPackage`'s answer, or a throw. */
    ensure?: (request: any) => Promise<any>;
    /** `saveMetaItem`, per call. */
    save?: (request: any) => Promise<any>;
    /** Booted code packages — `engine.manifests`. */
    codePackages?: string[];
    /** Registered packages beside the base. */
    packages?: Record<string, { manifest: Record<string, unknown> }>;
    /** [#40333] `ensureOrganizationCustomizationPackage`'s answer, or a throw. */
    ensureOrg?: (request: any) => Promise<any>;
    /** Leave the protocol without its pair doors. */
    noDoors?: boolean;
    /** A ledger entry written before boot, so `kernel:ready` rehydrates it. */
    ledgered?: Record<string, unknown>;
    /** [ADR-0168 D2] The object extensions the pair, or the organization customization package, already holds here. */
    heldExtensions?: Array<Record<string, unknown>>;
    /** The published translations of the package installed (the pair, or the organization customization package), as the list read answers them, or what that read fails with. */
    heldTranslations?: unknown[] | Error;
    /** [#46793] `deleteMetaItem`, per call. */
    deleteItem?: (request: any) => Promise<any>;
    /** [#42515] What the save door's judge answers per item; every item is accepted when absent. */
    judge?: (request: any, earlier: any[]) => { error: unknown; missingGrantObjects?: string[]; missingGrantObjectsAlone?: boolean } | undefined;
    /** [#44074] What the undo of a failed pair install answers; nothing was written to put back when absent. */
    undo?: Partial<MetaItemSavesUndo>;
    /** [#44074] The written items an undo would leave where they are. */
    keptItems?: () => Promise<Array<{ type: string; name: string }>>;
    /** [#44074] The items of the package this install did not write. */
    addedByOthers?: () => Promise<Array<{ type: string; name: string }>>;
    /** [#44074] What stays of the written items after the package was deleted whole. */
    afterPackageDeleted?: MetaItemSavesUndo['leftBehind'];
    /** [#42515] The permission sets the platform ships here, by the objects they grant on. */
    platformSets?: Record<string, string[]>;
}

/** Saves go straight to the protocol's own door; what the undo finds and answers is the case's. */
function standInSaves(answers: Record<string, unknown>) {
    undoable.mockReset();
    undoable.mockImplementation((protocol: any) => ({ save: (request: unknown) => protocol.saveMetaItem(request), ...answers }));
}

/** The package the platform's own permission sets come from, in the fakes. */
const PLATFORM = 'com.objectstack.plugin-security';

async function mount(dir: string, opts: MountOptions = {}) {
    judge.mockReset();
    judge.mockImplementation(async (_protocol: unknown, request: any, earlier: any[] = []) => {
        const refused = opts.judge?.(request, earlier);
        return refused ? { accepted: false, missingGrantObjects: [], missingGrantObjectsAlone: false, ...refused } : { accepted: true };
    });
    const undo = vi.fn(async (_trail: { actor?: string; message: string }) => {
        if (opts.undoFails) throw opts.undoFails;
        return { restored: [], removed: [], notUndone: [], leftBehind: [], ...opts.undo };
    });
    standInSaves({
        undo, keptItems: opts.keptItems ?? (async () => []), addedByOthers: opts.addedByOthers ?? (async () => []),
        afterPackageDeleted: async () => opts.afterPackageDeleted ?? [],
    });
    const routes = new Map<string, Handler>();
    const rawApp = {
        get: (p: string, h: Handler) => routes.set(`GET ${p}`, h),
        post: (p: string, h: Handler) => routes.set(`POST ${p}`, h),
        delete: (p: string, h: Handler) => routes.set(`DELETE ${p}`, h),
    };
    if (opts.ledgered) {
        new LocalManifestSource(dir).write({
            packageId: PAIR, versionId: 'local', manifestId: PAIR, version: '0.1.0',
            manifest: opts.ledgered, installedAt: new Date(0).toISOString(), installedBy: INSTALLER,
        });
    }
    const hooks = new Map<string, any>();
    const register = vi.fn(async () => undefined);
    const syncSchemas = vi.fn(async () => undefined);
    const ensureCustomizationPackage = vi.fn(opts.ensure ?? (async () => ({
        basePackageId: BASE, packageId: PAIR, namespace: 'showcase_custom', dependencyRange: '^0', created: true, writable: true,
    })));
    const saveMetaItem = vi.fn(opts.save ?? (async (request: any) => ({ success: true, type: request.type, name: request.name })));
    const deleteMetaItem = vi.fn(opts.deleteItem ?? (async (_request: any) => ({ success: true })));
    const deletePackage = vi.fn(async () => ({ success: true, deletedCount: 2, failedCount: 0 }));
    const ensureOrganizationCustomizationPackage = vi.fn(opts.ensureOrg ?? (async () => ({
        packageId: ORG, namespace: ORG_NS, created: true, writable: true,
    })));
    const packages: Record<string, { manifest: Record<string, unknown> }> = {
        [BASE]: { manifest: { id: BASE, namespace: 'showcase', version: '0.1.0', name: 'Showcase' } },
        ...(opts.platformSets ? { [PLATFORM]: { manifest: { id: PLATFORM, namespace: 'sys' } } } : {}),
        ...(opts.packages ?? {}),
    };
    const platformSets = Object.entries(opts.platformSets ?? {}).map(([name, objects]) => ({
        name, _packageId: PLATFORM, objects: Object.fromEntries(objects.map((o) => [o, { allowRead: true }])),
    }));
    const services: Record<string, any> = {
        manifest: { register },
        auth: installerAuthService(INSTALLER),
        objectql: withInstallerGrants({
            syncSchemas,
            manifests: new Map((opts.codePackages ?? []).map((id) => [id, { id }])),
            registry: {
                getAllPackages: () => [],
                getNamespaceOwners: () => [],
                getPackage: (id: string) => packages[id],
                getObjectExtensionsOf: (id: string) => (id === PAIR || id === ORG ? opts.heldExtensions ?? [] : []),
                getArtifactItem: (type: string, name: string) =>
                    (type === 'permission' ? platformSets.find((set) => set.name === name) : undefined),
            },
        }, INSTALLER),
        protocol: opts.noDoors ? {} : {
            ensureCustomizationPackage, ensureOrganizationCustomizationPackage, saveMetaItem, deleteMetaItem, deletePackage,
            // The override gate reads the base's items through this door too, so a file with an override has none here.
            ...(opts.heldTranslations ? { getMetaItems: async ({ type, packageId }: { type: string; packageId?: string }) => {
                if (opts.heldTranslations instanceof Error) throw opts.heldTranslations;
                return { type, items: type === 'translation' && (packageId === ORG || packageId === PAIR) ? opts.heldTranslations : [] };
            } } : {}),
            ...(opts.editsManifests ? {
                updatePackage: async ({ packageId, patch }: { packageId: string; patch: Record<string, unknown> }) => {
                    packages[packageId] = { manifest: { ...packages[packageId].manifest, ...patch } };
                },
            } : {}),
        },
    };
    if (opts.platformSets) {
        // Beside the installer's own set, which the fixture's reader resolves.
        bindSecurityCatalogReader(services.objectql, {
            ...securityCatalogReaderOf(services.objectql)!,
            list: async () => platformSets.map((definition) => ({
                type: 'permission' as const, name: definition.name, definition, source: 'registry' as const, packageId: PLATFORM,
            })),
        });
    }
    const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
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
    const plugin = new MarketplaceInstallLocalPlugin({ controlPlaneUrl: 'off', storageDir: dir });
    await plugin.start(ctx as any);
    await hooks.get('kernel:ready')?.();
    register.mockClear();
    syncSchemas.mockClear();
    return {
        install: (manifest: unknown) => routes.get(`POST ${ROUTE}`)!(makeC({ manifest })),
        installWith: (body: Record<string, unknown>) => routes.get(`POST ${ROUTE}`)!(makeC(body)),
        ensureOrganizationCustomizationPackage,
        register,
        syncSchemas,
        ensureCustomizationPackage,
        saveMetaItem,
        deleteMetaItem,
        deletePackage,
        undo,
        logger,
        packages,
        ledgerHas: (id: string) => new LocalManifestSource(dir).read(id).entry !== null,
    };
}

let dir: string;
let savedPosture: string | undefined;
beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'mil-customization-pair-'));
    savedPosture = process.env.OS_TENANCY_POSTURE;
    delete process.env.OS_TENANCY_POSTURE;
});
afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
    if (savedPosture === undefined) delete process.env.OS_TENANCY_POSTURE;
    else process.env.OS_TENANCY_POSTURE = savedPosture;
    vi.restoreAllMocks();
});

/** A refusal as the save door words one. */
class RefusedItem extends Error {
    constructor(message: string, readonly status = 422, readonly code = 'INVALID_METADATA', extra: Record<string, unknown> = {}) {
        super(message);
        Object.assign(this, extra);
    }
}

/** Nothing was registered, synced or ledgered as code. */
function expectNoCodeInstall(h: Awaited<ReturnType<typeof mount>>) {
    expect(h.register).not.toHaveBeenCalled();
    expect(h.syncSchemas).not.toHaveBeenCalled();
    expect(h.ledgerHas(PAIR)).toBe(false);
}

describe('install-local — a paired customization package is installed into the writable pair', () => {
    it('writes every item through the save door into the ensured pair, and registers nothing as code', async () => {
        const h = await mount(dir);
        const res = await h.install(exportedPair());
        expect(res.status).toBe(200);
        expect(h.ensureCustomizationPackage).toHaveBeenCalledWith({ basePackageId: BASE });
        expect(h.saveMetaItem.mock.calls.map(([r]: any[]) => r)).toEqual([
            {
                type: 'view', name: 'showcase_task.in_progress', mode: 'publish', packageId: PAIR, actor: INSTALLER,
                item: { name: 'showcase_task.in_progress', label: 'In progress (ours)', overrides: OVERRIDES },
            },
            {
                type: 'dashboard', name: 'showcase_chart_gallery', mode: 'publish', packageId: PAIR, actor: INSTALLER,
                item: { name: 'showcase_chart_gallery', label: 'Gallery (ours)', overrides: OVERRIDES },
            },
        ]);
        expect(res.payload.data).toMatchObject({
            manifestId: PAIR,
            version: '0.1.0',
            customizationPair: { basePackageId: BASE, packageId: PAIR, created: true, writable: true },
            writtenCount: 2,
            written: [{ type: 'view', name: 'showcase_task.in_progress' }, { type: 'dashboard', name: 'showcase_chart_gallery' }],
        });
        expect(res.payload.data).not.toHaveProperty('hotLoaded');
        expect(res.payload.data).not.toHaveProperty('seeded');
        expectNoCodeInstall(h);
        expect(h.deletePackage).not.toHaveBeenCalled();
    });

    it('writes into a pair that already exists, and says it was not created', async () => {
        const h = await mount(dir, {
            ensure: async () => ({ basePackageId: BASE, packageId: PAIR, namespace: 'showcase_custom', created: false, writable: true }),
        });
        const res = await h.install(exportedPair());
        expect(res.status).toBe(200);
        expect(res.payload.data.customizationPair.created).toBe(false);
        expect(h.saveMetaItem).toHaveBeenCalledTimes(2);
        expectNoCodeInstall(h);
    });

    it('reports seed `data` as not loaded, and writes the items', async () => {
        const h = await mount(dir);
        const res = await h.install(exportedPair({ data: [{ object: 'showcase_task', records: [{ title: 'First' }] }] }));
        expect(res.status).toBe(200);
        expect(res.payload.data.seeded).toMatchObject({ mode: 'skipped' });
        expect(h.saveMetaItem).toHaveBeenCalledTimes(2);
    });
});

// [#43949] An administrator's translations of an installed app live in its
// pair; the export carries them as `translations`, one bundle per item (a
// bundle names no item), in the order the server merges them. [#46793] The
// install writes one `translation` item for each thing and language, under the
// name Studio gives a rename of it. Over a store keyed as the save door keys a
// row (type, name, package): installed twice, the texts are there once; two
// items of one language lose no text.
describe('[#43949] install-local — a pair install writes the translations of its export', () => {
    /** What the pair's export carries for two Chinese items and one Japanese one. */
    const translations = [
        { 'zh-CN': { objects: { showcase_task: { label: '改' } } } },
        { 'zh-CN': { dashboards: { showcase_chart_gallery: { label: '图库' } } } },
        { 'ja-JP': { objects: { showcase_task: { label: 'タスク' } } } },
    ];

    /** The pair's export with these translations and nothing else. */
    const withWords = (bundles: unknown[]) => exportedPair({ dashboards: [], viewItems: [], translations: bundles });

    it('writes one item for each thing and language, and a second install leaves the texts there once', async () => {
        const rows = new Map<string, Record<string, unknown>>();
        const h = await mount(dir, {
            heldTranslations: [],
            save: async (request: any) => {
                rows.set(`${request.type}/${request.name}@${request.packageId}`, request.item);
                return { success: true, type: request.type, name: request.name };
            },
        });
        const first = await h.install(withWords(translations));
        expect(first.status, JSON.stringify(first.payload)).toBe(200);
        expect(first.payload.data.written.map(({ name }: any) => name)).toEqual([
            'showcase_task_fields_zh_cn', 'showcase_chart_gallery_dashboard_zh_cn', 'showcase_task_fields_ja_jp',
        ]);
        const second = await h.install(withWords(translations));
        expect(second.status, JSON.stringify(second.payload)).toBe(200);

        expect(Object.fromEntries([...rows].filter(([key]) => key.startsWith('translation/')))).toEqual({
            [`translation/showcase_task_fields_zh_cn@${PAIR}`]: {
                name: 'showcase_task_fields_zh_cn', locale: 'zh-CN', objects: { showcase_task: { label: '改' } },
            },
            [`translation/showcase_chart_gallery_dashboard_zh_cn@${PAIR}`]: {
                name: 'showcase_chart_gallery_dashboard_zh_cn', locale: 'zh-CN', dashboards: { showcase_chart_gallery: { label: '图库' } },
            },
            [`translation/showcase_task_fields_ja_jp@${PAIR}`]: {
                name: 'showcase_task_fields_ja_jp', locale: 'ja-JP', objects: { showcase_task: { label: 'タスク' } },
            },
        });
        expect(h.saveMetaItem.mock.calls.filter(([r]: any[]) => r.type === 'translation')
            .every(([r]: any[]) => r.mode === 'publish' && r.packageId === PAIR && r.actor === INSTALLER)).toBe(true);
        expect(h.deleteMetaItem).not.toHaveBeenCalled();
        expectNoCodeInstall(h);
    });

    // [#46793] Until then an install wrote every text of a language into one
    // item named after the package. The next one takes that item over.
    describe('the item an earlier install named after the package', () => {
        const EARLIER = 'showcase_custom_zh_cn';
        const held = [
            { name: EARLIER, locale: 'zh-CN', objects: { showcase_task: { label: '旧', fields: { title: { label: '标题' } } } } },
            { name: 'showcase_task_fields_zh_cn', locale: 'zh-CN', objects: { showcase_task: { label: '后来改的', pluralLabel: '任务们' } } },
            { name: 'zh_cn', locale: 'zh-CN', objects: { showcase_task: { label: '手写的' } } },
        ];
        const file = () => withWords([translations[0]]);
        const saveAnswer = async (request: any) => ({ success: true, version: `v-${request.name}` });

        it('is emptied after the file is written and then removed, as this install left it; what the file does not carry is named', async () => {
            const h = await mount(dir, { heldTranslations: held, save: saveAnswer });
            const res = await h.install(file());
            expect(res.status, JSON.stringify(res.payload)).toBe(200);
            expect(h.saveMetaItem.mock.calls.map(([request]: any[]) => request.item)).toEqual([
                { name: 'showcase_task_fields_zh_cn', locale: 'zh-CN', objects: { showcase_task: { label: '改' } } },
                { name: EARLIER, locale: 'zh-CN' },
            ]);
            expect(h.deleteMetaItem.mock.calls.map(([request]: any[]) => request)).toEqual([expect.objectContaining({
                type: 'translation', name: EARLIER, packageId: PAIR, parentVersion: `v-${EARLIER}`, actor: INSTALLER,
            })]);
            expect(res.payload.data.replacedTexts).toEqual([
                { type: 'translation', name: 'showcase_task_fields_zh_cn', locale: 'zh-CN', removed: [{ key: 'showcase_task.pluralLabel', held: '任务们' }] },
                { type: 'translation', name: EARLIER, locale: 'zh-CN', removed: [{ key: 'showcase_task.fields.title.label', held: '标题' }] },
            ]);
            expect(h.logger.warn.mock.calls.filter(([m]: any[]) => String(m).includes(res.payload.data.replacedTextsNote))).toHaveLength(1);
            // Gone, so it is no item this install wrote; the answer says so.
            expect(res.payload.data.written).toEqual([{ type: 'translation', name: 'showcase_task_fields_zh_cn' }]);
            expect(res.payload.data.writtenCount).toBe(1);
            expect(res.payload.data.note).toContain(EARLIER);
        });

        it('stays, and is answered as written, when its removal fails: the install is complete', async () => {
            const h = await mount(dir, {
                heldTranslations: held, save: saveAnswer, deleteItem: async () => { throw new RefusedItem('Changed since.', 409, 'METADATA_CONFLICT'); },
            });
            const res = await h.install(file());
            expect(res.status).toBe(200);
            expect(res.payload.data.written).toContainEqual({ type: 'translation', name: EARLIER });
            // The answer says why an item without a text is among those written, and not that it is gone.
            expect(res.payload.data.note).toContain(EARLIER);
            expect(res.payload.data.note).toContain('Changed since.');
            expect(res.payload.data.note).not.toContain('is gone');
            expect(h.logger.warn.mock.calls.some(([m]: any[]) => String(m).includes(EARLIER) && String(m).includes('Changed since.'))).toBe(true);
        });

        it.each([
            ['an empty bundle of its language', {}],
            ['a rename that was made and then cleared', { objects: { showcase_task: { fields: {} } } }],
        ])('is left alone, and so is a rename held here, by a file that holds only %s', async (_what, bundle) => {
            const h = await mount(dir, { heldTranslations: held, save: saveAnswer });
            const res = await h.install(withWords([{ 'zh-CN': bundle }]));
            expect(res.status, JSON.stringify(res.payload)).toBe(200);
            expect(h.saveMetaItem).not.toHaveBeenCalled();
            expect(h.deleteMetaItem).not.toHaveBeenCalled();
            expect(res.payload.data.written).toEqual([]);
            expect(res.payload.data).not.toHaveProperty('replacedTexts');
        });

        it.each([
            ['a write fails', { save: async (request: any) => { if (request.name === EARLIER) throw new RefusedItem('No.'); return { success: true }; } }, 1],
            ['the check refuses the file', { judge: (request: any) => (request.name === EARLIER ? { error: new RefusedItem('Locked.') } : undefined) }, 0],
        ])('is not removed when %s', async (_what, fails, undone) => {
            const h = await mount(dir, { heldTranslations: held, ensure: async () => ({
                basePackageId: BASE, packageId: PAIR, namespace: 'showcase_custom', created: false, writable: true,
            }), ...fails } as MountOptions);
            const res = await h.install(file());
            expect(res.status).toBe(422);
            expect(h.deleteMetaItem).not.toHaveBeenCalled();
            expect(h.undo).toHaveBeenCalledTimes(undone);
        });

        it('a failed read of the held translations writes nothing, and a file without any asks for none', async () => {
            const h = await mount(dir, { heldTranslations: new Error('the store is gone') });
            const res = await h.install(file());
            expect([res.status, res.payload.success]).toEqual([500, false]);
            expect(res.payload.error.message).toContain('Nothing was installed or written.');
            expect(h.ensureCustomizationPackage).not.toHaveBeenCalled();
            expect(h.saveMetaItem).not.toHaveBeenCalled();
            expect((await h.install(exportedPair({ dashboards: [], viewItems: [], positions: [{ name: 'showcase_custom_lead', label: 'Lead' }] }))).status).toBe(200);
        });
    });
});

describe('[ADR-0168 D2] install-local — a pair install names each access adjustment it replaces', () => {
    const withExtension = (sharingModel: string) => exportedPair({ objectExtensions: [{ extend: 'showcase_task', sharingModel }] });

    it('a row the pair holds with another sharing model is logged once every item is written, and listed in the answer', async () => {
        const h = await mount(dir, {
            ensure: async () => ({ basePackageId: BASE, packageId: PAIR, namespace: 'showcase_custom', created: false, writable: true }),
            heldExtensions: [{ extend: 'showcase_task', sharingModel: 'private', _packageId: PAIR }],
        });
        const res = await h.install(withExtension('public_read'));
        expect(res.status).toBe(200);
        expect(res.payload.data.replacedAdjustments).toEqual([
            { type: 'object_extension', name: 'showcase_task', changes: [{ key: 'sharingModel', held: 'private', incoming: 'public_read' }] },
        ]);
        expect(res.payload.data.replacedAdjustmentsNote).toContain("object 'showcase_task' (sharingModel private → public_read)");
        const warned = h.logger.warn.mock.calls.findIndex(([m]: any[]) => String(m).includes('replaces 1 access adjustment(s)'));
        expect(warned).toBeGreaterThanOrEqual(0);
        expect(h.logger.warn.mock.invocationCallOrder[warned]).toBeGreaterThan(Math.max(...h.saveMetaItem.mock.invocationCallOrder));
        expect(h.saveMetaItem.mock.calls.map(([r]: any[]) => r.type)).toContain('object_extension');
    });

    it.each([
        ['the check refuses the file', { judge: () => ({ error: new RefusedItem('No.') }) }],
        ['a write fails', { save: async () => { throw new RefusedItem('No.'); } }],
    ] as Array<[string, MountOptions]>)('[#44074] nothing is logged as replaced when %s', async (_when, refusing) => {
        const h = await mount(dir, { heldExtensions: [{ extend: 'showcase_task', sharingModel: 'private' }], ...refusing });
        expect((await h.install(withExtension('public_read'))).status).toBe(422);
        expect(h.logger.warn.mock.calls.some(([m]: any[]) => String(m).includes('access adjustment(s)'))).toBe(false);
    });

    // The save door asks before a live field goes. The file replaces the pair's
    // extension by design, and this route has no way to answer the question.
    it('an object extension is checked and written with `force`; every other item without it', async () => {
        const h = await mount(dir);
        expect((await h.install(withExtension('public_read'))).status).toBe(200);
        const forced = (calls: any[]) => calls.map((r) => [r.type, r.force]);
        const expected = [['object_extension', true], ['view', undefined], ['dashboard', undefined]];
        expect(forced(judge.mock.calls.map(([, request]) => request))).toEqual(expected);
        expect(forced(h.saveMetaItem.mock.calls.map(([request]: any[]) => request))).toEqual(expected);
    });

    it('a body that drops the held sharing model names it as not set', async () => {
        const h = await mount(dir, { heldExtensions: [{ extend: 'showcase_task', sharingModel: 'private' }] });
        const res = await h.install(exportedPair({ objectExtensions: [{ extend: 'showcase_task', label: 'Task (ours)' }] }));
        expect(res.status).toBe(200);
        expect(res.payload.data.replacedAdjustments[0].changes).toEqual([{ key: 'sharingModel', held: 'private', incoming: undefined }]);
        expect(res.payload.data.replacedAdjustmentsNote).toContain('sharingModel private → not set');
    });

    it('CONTROL: the same value, or a target the pair does not adjust, replaces nothing and adds no key', async () => {
        const same = await mount(dir, { heldExtensions: [{ extend: 'showcase_task', sharingModel: 'public_read' }] });
        const res = await same.install(withExtension('public_read'));
        expect(res.status).toBe(200);
        expect(res.payload.data).not.toHaveProperty('replacedAdjustments');
        expect(same.logger.warn.mock.calls.some(([m]: any[]) => String(m).includes('access adjustment(s)'))).toBe(false);
        const other = await mount(dir, { heldExtensions: [{ extend: 'showcase_project', sharingModel: 'private' }] });
        expect((await other.install(withExtension('public_read'))).payload.data).not.toHaveProperty('replacedAdjustments');
    });
});

/**
 * [#45537] The file's object extension is saved whole over the held one, so a
 * field it does not carry goes and one it carries with another type changes.
 *
 * A LIVE field here is one the package's own extension declares and no other
 * layer serves in its place. What the object serves once that extension is
 * left out is not lost by the install.
 */
describe('install-local — an install names each field its object extensions remove or retype', () => {
    const text = (label = 'Field') => ({ type: 'text', label });
    const number = { type: 'number', label: 'Field' };
    const TASK = 'showcase_task';

    describe('which fields are named, over the real registry', () => {
        const OTHER = 'com.example.other';

        /** The fields named when the pair holds `held` and the file carries `incoming` (nothing at all when absent). */
        function named(held: Record<string, unknown>, incoming: Record<string, unknown> | undefined, others: (r: SchemaRegistry) => void = () => {}) {
            const registry = new SchemaRegistry();
            registry.logLevel = 'silent';
            registry.registerObject({ name: TASK, label: 'Task', fields: { title: text(), stage: text() } } as never, BASE);
            registry.registerObjectExtension({ extend: TASK, fields: held }, PAIR);
            others(registry);
            const plan = planCustomizationPairInstall({ objectExtensions: incoming === undefined ? [] : [{ extend: TASK, fields: incoming }] });
            if (!plan.ok) throw new Error(plan.problems.join('; '));
            return replacedExtensionFields(plan.items, heldExtensionFieldsOf(registry as never, PAIR));
        }
        const changes = (...args: Parameters<typeof named>) => named(...args).flatMap((r) => r.changes);

        it('a removed field with its type, and a retyped one with both; a kept or a new field is not named', () => {
            expect(named({ badge__c: text(), level__c: text(), kept__c: text('Old') }, { level__c: number, kept__c: text('New'), new__c: text() })).toEqual([{
                type: 'object_extension', name: TASK,
                changes: [
                    { field: 'badge__c', change: 'removed', held: 'text' },
                    { field: 'level__c', change: 'retyped', held: 'text', incoming: 'number' },
                ],
            }]);
        });

        it('CONTROL: an extension the file does not carry is left as it is, so nothing is named', () => {
            expect(named({ badge__c: text() }, undefined)).toEqual([]);
        });

        it('a field the object itself declares is still served from there: no loss with the same type, a retype with another', () => {
            expect(changes({ stage: text('Ours') }, {})).toEqual([]);
            expect(changes({ stage: number }, {})).toEqual([{ field: 'stage', change: 'retyped', held: 'number', incoming: 'text' }]);
        });

        it('so is a field another package adds; from a disabled one it is served by nobody, and is named', () => {
            const other = (r: SchemaRegistry) => {
                r.installPackage({ id: OTHER, name: 'Other', version: '1.0.0', type: 'module' } as never, 'code');
                r.registerObjectExtension({ extend: TASK, fields: { badge__c: text() } }, OTHER);
            };
            expect(changes({ badge__c: text() }, {}, other)).toEqual([]);
            expect(changes({ badge__c: text() }, {}, (r) => { other(r); r.disablePackage(OTHER); }))
                .toEqual([{ field: 'badge__c', change: 'removed', held: 'text' }]);
        });

        it('a field another package already serves over the held one does not change, and is not named', () => {
            const over = (r: SchemaRegistry) => { r.registerObjectExtension({ extend: TASK, priority: 900, fields: { badge__c: number } }, OTHER); };
            expect(changes({ badge__c: text() }, {}, over)).toEqual([]);
        });
    });

    const NOTE = "The install removes or retypes 2 field(s) 'PACKAGE' added here: object 'OBJECT' (badge__c removed, level__c text → number). "
        + "The package's row is saved whole over the one held here. The values already stored stay in the table, "
        + 'and a value of a retyped field may not fit the new type.';
    const noteOf = (id: string, object: string) => NOTE.replace('PACKAGE', id).replace('OBJECT', object);
    const held = (object: string) => [{ extend: object, fields: { badge__c: text(), level__c: text() } }];
    const incoming = (object: string) => ({ objectExtensions: [{ extend: object, fields: { level__c: number } }] });
    const orgBody = (extra: Record<string, unknown>) => ({
        permissions: [{ name: 'sales_read', label: 'Sales read', objects: {} }],
        id: ORG, name: 'Organization customization', version: '0.1.0', namespace: ORG_NS, ...extra,
    });
    const fieldLines = (h: Awaited<ReturnType<typeof mount>>) =>
        h.logger.warn.mock.calls.map(([m]: any[]) => String(m)).filter((m: string) => m.includes('removes or retypes'));

    it.each([
        ['a pair', PAIR, TASK, exportedPair],
        ['the organization customization package', ORG, 'sys_user', orgBody],
    ] as const)('%s: the install goes ahead, and the answer and one log line name them', async (_what, id, object, bodyWith) => {
        const h = await mount(dir, { heldExtensions: held(object) });
        const res = await h.install(bodyWith(incoming(object)));
        expect(res.status, JSON.stringify(res.payload)).toBe(200);
        expect(res.payload.data.replacedFields).toEqual([{
            type: 'object_extension', name: object,
            changes: [
                { field: 'badge__c', change: 'removed', held: 'text' },
                { field: 'level__c', change: 'retyped', held: 'text', incoming: 'number' },
            ],
        }]);
        expect(res.payload.data.replacedFieldsNote).toBe(noteOf(id, object));
        expect(fieldLines(h)).toEqual([expect.stringContaining(noteOf(id, object))]);
        expect(res.payload.data).not.toHaveProperty('replacedAdjustments');
    });

    it.each([
        ['a pair', TASK, exportedPair],
        ['the organization customization package', 'sys_user', orgBody],
    ] as const)('CONTROL: %s that keeps every field adds no key and logs no line', async (_what, object, bodyWith) => {
        const h = await mount(dir, { heldExtensions: held(object) });
        const res = await h.install(bodyWith({ objectExtensions: held(object) }));
        expect(res.status).toBe(200);
        expect(res.payload.data).not.toHaveProperty('replacedFields');
        expect(res.payload.data).not.toHaveProperty('replacedFieldsNote');
        expect(fieldLines(h)).toEqual([]);
    });

    it('a pair whose write fails is put back, so no field is named as gone', async () => {
        const h = await mount(dir, { heldExtensions: held(TASK), save: async () => { throw new RefusedItem('No.'); } });
        const res = await h.install(exportedPair(incoming(TASK)));
        expect(res.status).toBe(422);
        expect(JSON.stringify(res.payload)).not.toContain('replacedFields');
        expect(fieldLines(h)).toEqual([]);
    });

    it('the organization customization package keeps what was written before a failure, so the failure names the fields that took', async () => {
        const failAt = (type: string) => async (request: any) => {
            if (request.type === type) throw new RefusedItem('No.');
            return { success: true };
        };
        const after = await mount(dir, { heldExtensions: held('sys_user'), save: failAt('permission') });
        const { details } = (await after.install(orgBody(incoming('sys_user')))).payload.error;
        expect(details.replacedFields).toMatchObject([{ name: 'sys_user' }]);
        expect(details.replacedFieldsNote).toBe(noteOf(ORG, 'sys_user'));
        expect(after.logger.error.mock.calls.some(([m]: any[]) => String(m).includes(noteOf(ORG, 'sys_user')))).toBe(true);
        const before = await mount(dir, { heldExtensions: held('sys_user'), save: failAt('object_extension') });
        expect((await before.install(orgBody(incoming('sys_user')))).payload.error.details).not.toHaveProperty('replacedFields');
    });
});

const existingPair = async () => ({ basePackageId: BASE, packageId: PAIR, namespace: 'showcase_custom', created: false, writable: true });

describe('[#44074] install-local — a pair is checked whole before its first item is written', () => {
    const issues = [{ path: 'widgets[0].dataset', message: "no dataset named 'sales'", code: 'custom' }];
    const refuseBoth = (request: any) => (request.type === 'view'
        ? { error: new RefusedItem("Field 'nope' is not a field of 'showcase_task'.", 400, 'VALIDATION_ERROR') }
        : { error: new RefusedItem('dashboard/showcase_chart_gallery names a dataset that does not exist.', 422, 'INVALID_METADATA', { issues }) });

    it('one answer names every refused item, with the first one\'s status and code; nothing is saved and the pair stays', async () => {
        const h = await mount(dir, { ensure: existingPair, judge: refuseBoth });
        const res = await h.install(exportedPair());
        expect(res.status).toBe(400);
        const { code, message, details } = res.payload.error;
        expect(code).toBe('VALIDATION_ERROR');
        expect(details).toEqual({
            failed: { type: 'view', name: 'showcase_task.in_progress', path: 'viewItems[0]' },
            refused: [
                { type: 'view', name: 'showcase_task.in_progress', path: 'viewItems[0]', code: 'VALIDATION_ERROR', message: "Field 'nope' is not a field of 'showcase_task'." },
                {
                    type: 'dashboard', name: 'showcase_chart_gallery', path: 'dashboards[0]', code: 'INVALID_METADATA',
                    message: 'dashboard/showcase_chart_gallery names a dataset that does not exist.', issues,
                },
            ],
            written: [],
            notWritten: [{ type: 'dashboard', name: 'showcase_chart_gallery' }],
        });
        expect(message).toContain('2 of its 2 items cannot be saved here');
        expect(message).toContain("view 'showcase_task.in_progress' (`viewItems[0]`): Field 'nope' is not a field of 'showcase_task'.");
        expect(message).toContain("dashboard 'showcase_chart_gallery' (`dashboards[0]`): dashboard/showcase_chart_gallery names a dataset that does not exist.");
        expect(message).toContain('Nothing was changed');
        expect(h.saveMetaItem).not.toHaveBeenCalled();
        expect(h.deletePackage).not.toHaveBeenCalled();
        expect(h.undo).not.toHaveBeenCalled();
        expectNoCodeInstall(h);
    });

    it('every item is asked as it would be saved, in write order, with the file\'s items before it', async () => {
        const h = await mount(dir);
        await h.install(exportedPair());
        const asked = judge.mock.calls.map(([, request, earlier]) => ({ request, earlier: earlier.map((e: any) => [e.type, e.name]) }));
        expect(asked.map(({ request }) => request)).toEqual(h.saveMetaItem.mock.calls.map(([request]: any[]) => request));
        expect(asked.map(({ earlier }) => earlier)).toEqual([[], [['view', 'showcase_task.in_progress']]]);
        expect(Math.max(...judge.mock.invocationCallOrder)).toBeLessThan(h.saveMetaItem.mock.invocationCallOrder[0]!);
    });

    it("[#48282] the file's datasets are stated whole beside every item, in the check and in the write", async () => {
        const h = await mount(dir);
        const gallery = { name: 'showcase_custom_gallery', label: 'Gallery', object: 'showcase_task', dimensions: [], measures: [{ name: 'n', aggregate: 'count' }] };
        await h.install(exportedPair({ datasets: [gallery] }));
        const saved = h.saveMetaItem.mock.calls.map(([request]: any[]) => request);
        expect(saved.map(({ type }: any) => type)).toEqual(['view', 'dataset', 'dashboard']);
        for (const request of [...saved, ...judge.mock.calls.map(([, asked]) => asked)]) expect(request.plannedDatasets).toEqual([gallery]);
    });

    it('the package the check needed is deleted again when the install made it', async () => {
        const h = await mount(dir, { judge: refuseBoth });
        const res = await h.install(exportedPair());
        expect(res.status).toBe(400);
        expect(res.payload.error.message).toContain('Nothing was changed');
        expect(h.deletePackage).toHaveBeenCalledExactlyOnceWith({ packageId: PAIR, actor: INSTALLER });
        expect(h.saveMetaItem).not.toHaveBeenCalled();
    });

    it('that package not removable: the answer says so, never that nothing was changed, and it is logged at error', async () => {
        const h = await mount(dir, { judge: refuseBoth });
        h.deletePackage.mockResolvedValueOnce({ success: false, deletedCount: 0, failedCount: 1 });
        const { message } = (await h.install(exportedPair())).payload.error;
        expect(message).toContain('could NOT be removed again');
        expect(message).toContain(`delete the package '${PAIR}' to finish`);
        expect(message).not.toContain('Nothing was changed');
        expect(h.logger.error).toHaveBeenCalledWith(expect.stringContaining('was NOT fully removed'));
    });

    it.each([
        ['the judge throws', (() => { throw new Error('connect ECONNREFUSED 10.0.0.7'); }) as any],
        ['the save door answers no verdict', () => ({ error: new Error('connect ECONNREFUSED 10.0.0.7') })],
    ])('a check that fails (%s) answers 500 at its item, withholds the reason, and saves nothing', async (_what, failing) => {
        const h = await mount(dir, { ensure: existingPair, judge: failing });
        const res = await h.install(exportedPair());
        expect(res.status).toBe(500);
        expect(res.payload.error.message).toContain("view 'showcase_task.in_progress' (`viewItems[0]`) could not be checked");
        expect(JSON.stringify(res.payload)).not.toContain('10.0.0.7');
        expect(res.payload.error.details).toMatchObject({ failed: { name: 'showcase_task.in_progress' }, written: [] });
        expect(h.saveMetaItem).not.toHaveBeenCalled();
        expect(h.logger.error).toHaveBeenCalledWith(expect.stringContaining('10.0.0.7'));
    });
});

describe('install-local — a pair item whose write fails after a clean check answers failure, never success', () => {
    const refusal = Object.assign(new Error("Field 'nope' is not a field of 'showcase_task'."), {
        status: 422, code: 'VALIDATION_ERROR',
    });
    const failAtDashboard = async (request: any) => { if (request.type === 'dashboard') throw refusal; return { success: true }; };
    const VIEW = { type: 'view', name: 'showcase_task.in_progress' };

    it('deletes the pair this install created, so nothing of the package remains', async () => {
        const h = await mount(dir, { save: failAtDashboard });
        const res = await h.install(exportedPair());
        expect(res.status).toBe(422);
        expect(res.payload.success).toBe(false);
        expect(res.payload.error.code).toBe('VALIDATION_ERROR');
        expect(res.payload.error.message).toContain(
            "dashboard 'showcase_chart_gallery' (`dashboards[0]`) could not be written — Field 'nope' is not a field of 'showcase_task'. ",
        );
        expect(res.payload.error.message).toContain('was removed again');
        expect(res.payload.error.message).toContain('was live for a short time');
        expect(res.payload.error.details).toMatchObject({
            failed: { type: 'dashboard', name: 'showcase_chart_gallery', path: 'dashboards[0]' },
            written: [VIEW],
            notWritten: [],
        });
        expect(h.deletePackage).toHaveBeenCalledWith({ packageId: PAIR, actor: INSTALLER });
        expect(h.undo).not.toHaveBeenCalled();
        expectNoCodeInstall(h);
    });

    it('[#44074] puts back what it wrote into a pair that existed before, and says so', async () => {
        const h = await mount(dir, { ensure: existingPair, save: failAtDashboard, undo: { restored: [VIEW] } });
        const res = await h.install(exportedPair());
        expect(res.status).toBe(422);
        const { message, details } = res.payload.error;
        expect(message).toContain('The 1 item this install had written was put back, so every item reads as it did before the install.');
        expect(message).toContain('was live for a short time');
        expect(message).not.toContain('stays');
        expect(details).toMatchObject({ written: [VIEW], notWritten: [], undone: { restored: [VIEW], removed: [], notUndone: [], leftBehind: [] } });
        expect(h.undo).toHaveBeenCalledExactlyOnceWith({ actor: INSTALLER, message: expect.stringContaining(PAIR) });
        expect(h.deletePackage).not.toHaveBeenCalled();
    });

    it('the first item\'s write fails in a pair that existed before: nothing was written, and the rest is listed', async () => {
        const h = await mount(dir, { ensure: existingPair, save: async () => { throw refusal; } });
        const res = await h.install(exportedPair());
        expect(res.status).toBe(422);
        expect(res.payload.error.message).toContain('Nothing was written before it, so nothing changed.');
        expect(res.payload.error.details).toMatchObject({
            written: [],
            notWritten: [{ type: 'dashboard', name: 'showcase_chart_gallery' }],
        });
        expect(h.deletePackage).not.toHaveBeenCalled();
    });

    // The rule: what an undo could not put back is named with what is live now, never passed over.
    it.each([
        ['failed', true, ['could not be put back', "the file's content for it is still live", 'The version from before this install is in its history']],
        ['failed', false, ['could not be put back', "the file's content for it is still live", 'It did not exist before this install: delete it.']],
        ['changed_since', true, ['was changed by somebody after this install wrote it', 'left as it is now', 'is in its history']],
        ['changed_since', false, ['was changed by somebody after this install wrote it', 'left as it is now']],
        ['in_use', false, ['people hold it already', "the file's content live"]],
        ['unknown', true, ['could not be read again after its write failed', 'Open it and compare', 'is in its history']],
        ['unknown', false, ['could not be read again after its write failed', 'It did not exist before this install']],
        ['still_served', true, ['is stored as it was', 'Restart the server.']],
    ] as const)('[#44074] an item the undo could not put back (%s, stood here before: %s) is named, and logged at error', async (reason, existedBefore, said) => {
        const h = await mount(dir, {
            ensure: existingPair, save: failAtDashboard,
            undo: { notUndone: [{ ...VIEW, reason, existedBefore, error: new Error('disk full on db-7') }] },
        });
        const { message, details } = (await h.install(exportedPair())).payload.error;
        expect(message).toContain("Of the 1 item this install had written, 0 were put back and 1 was not. view 'showcase_task.in_progress' ");
        for (const part of said) expect(message).toContain(part);
        expect(message).not.toContain('reads as it did');
        expect(details.undone).toEqual({ restored: [], removed: [], notUndone: [{ ...VIEW, reason, message: expect.stringContaining(said[0]) }], leftBehind: [] });
        // What the store threw is for the log alone.
        expect(JSON.stringify([message, details])).not.toContain('db-7');
        expect(h.logger.error).toHaveBeenCalledWith(expect.stringMatching(/in_progress' was not put back .*disk full on db-7/));
    });

    // The rule: what a save changed beside its item is told as well, by the item, with what to do.
    it.each([
        ['credential_removed', 'A stored credential of flow \'showcase_notify\' was removed and cannot be put back: it has to be entered again.'],
        ['credential_replaced', 'was replaced by the one in the file, and the earlier one cannot be put back: it has to be entered again.'],
        ['credential_unknown', 'may not be the one it had before this install: it has to be entered again.'],
        ['holders', 'Not everyone who held position \'showcase_seller\' and \'showcase_agent\' before this install was moved back from \'showcase_notify\''],
        ['table', 'The database table of the new object \'showcase_notify\' stays'],
        ['columns', 'the database table of object \'showcase_notify\' stays there: columns and indexes'],
    ] as const)('[#44074] what an item left behind (%s) is named in the message and in the details, and logged', async (what, said) => {
        const left = { type: 'flow', name: 'showcase_notify', what, error: new Error('disk full on db-7'),
            ...(what === 'holders' ? { from: ['showcase_seller', 'showcase_agent'] } : {}) };
        const h = await mount(dir, { ensure: existingPair, save: failAtDashboard, undo: { restored: [VIEW], leftBehind: [left] } });
        const { message, details } = (await h.install(exportedPair())).payload.error;
        expect(message).toContain('The 1 item this install had written was put back');
        expect(message).toContain(said);
        // Every item reads as before, and only a table or a column stays: anything else is a difference an item shows.
        expect(message.includes('reads as it did')).toBe(what === 'table' || what === 'columns');
        const { error: _cause, ...told } = left;
        expect(details.undone.leftBehind).toEqual([{ ...told, message: expect.stringContaining(said) }]);
        expect(JSON.stringify([message, details])).not.toContain('db-7');
        expect(h.logger.warn).toHaveBeenCalledWith(expect.stringMatching(/showcase_notify' this stays .*disk full on db-7/));
    });

    it.each([
        [['showcase_seller'], "position 'showcase_seller' is in use again, so its holders were left where they are.", false],
        [['showcase_seller', 'showcase_agent'], "position 'showcase_seller' is in use again, so its holders were left where they are.", true],
    ] as const)('[#44074] holders left where they are because the old name is in use again (from %j) are told with that reason', async (from, said, others) => {
        const left = { type: 'position', name: 'showcase_rep', what: 'holders', from: [...from], inUse: ['showcase_seller'] } as const;
        const h = await mount(dir, { ensure: existingPair, save: failAtDashboard, undo: { restored: [VIEW], leftBehind: [{ ...left, from: [...from], inUse: [...left.inUse] }] } });
        const { message, details } = (await h.install(exportedPair())).payload.error;
        expect(message).toContain(said);
        expect(message.includes('somebody changed')).toBe(others);
        expect(details.undone.leftBehind).toEqual([{ ...left, message: expect.stringContaining(said) }]);
    });

    it('[#44074] a position whose earlier name is off what is stored, and not off what is served, says to restart, and logs the cause', async () => {
        const h = await mount(dir, { ensure: existingPair, save: failAtDashboard, undo: { notUndone: [{
            type: 'position', name: 'showcase_rep', reason: 'in_use', existedBefore: false, stillServedNames: ['showcase_seller'], error: new Error('disk full on db-7'),
        }] } });
        const { message } = (await h.install(exportedPair())).payload.error;
        expect(message).toContain("Its earlier name 'showcase_seller' was taken off what is stored, but this server may still use it");
        expect(message).toContain('Restart the server.');
        expect(message).not.toContain('db-7');
        expect(h.logger.error).toHaveBeenCalledWith(expect.stringMatching(/showcase_rep' was not put back .*disk full on db-7/));
    });

    it('[#44074] the item whose own write failed is named too, when no item was written before it', async () => {
        const h = await mount(dir, { ensure: existingPair, save: async () => { throw refusal; }, undo: { leftBehind: [{ ...VIEW, what: 'credential_removed' }] } });
        const { message } = (await h.install(exportedPair())).payload.error;
        expect(message).toContain('No item was changed.');
        expect(message).toContain('has to be entered again');
        expect(message).not.toContain('nothing changed');
    });

    it('[#44074] a package that went whole names what its items left elsewhere', async () => {
        const h = await mount(dir, { save: failAtDashboard, afterPackageDeleted: [{ type: 'object_extension', name: 'showcase_task', what: 'columns' }] });
        const { message, details } = (await h.install(exportedPair())).payload.error;
        expect(message).toContain('was removed again');
        expect(message).toContain('the database table of object \'showcase_task\' stays there');
        expect(details.undone).toEqual({ restored: [], removed: [], notUndone: [], leftBehind: [expect.objectContaining({ name: 'showcase_task', what: 'columns' })] });
    });

    it('[#46731] the dependencies a refused file declared are taken back, and nobody else\'s, also when the undo itself fails', async () => {
        const OTHER = 'com.example.depots', THEIRS = 'com.example.yards';
        const manifestOf = (id: string, more = {}) => ({ manifest: { id, version: '1.0.0', ...more } });
        for (const failing of [{}, { undoFails: new Error('disk full') }]) {
            const packages: Record<string, { manifest: Record<string, unknown> }> = {
                [PAIR]: manifestOf(PAIR, { dependencies: { [BASE]: '^0' } }), [OTHER]: manifestOf(OTHER), [THEIRS]: manifestOf(THEIRS),
            };
            const seen: unknown[] = [];
            const h: Awaited<ReturnType<typeof mount>> = await mount(dir, {
                ensure: existingPair, editsManifests: true, packages, ...failing,
                save: async (request: any) => {
                    seen.push(h.packages[PAIR].manifest.dependencies);
                    // Somebody declares a package of their own while the file is written.
                    h.packages[PAIR].manifest.dependencies = { [BASE]: '^0', [OTHER]: '^1', [THEIRS]: '^1' };
                    return failAtDashboard(request);
                },
            });
            const answer = await h.install({ ...exportedPair(), dependencies: { [BASE]: '^0', [OTHER]: '^1' } }).catch((error: unknown) => error);
            expect(seen[0]).toEqual({ [BASE]: '^0', [OTHER]: '^1' });
            expect(h.packages[PAIR].manifest.dependencies).toEqual({ [BASE]: '^0', [THEIRS]: '^1' });
            expect(answer instanceof Error).toBe('undoFails' in failing);
        }
    });

    describe('[#44074] an item somebody else added to the package this install created', () => {
        const THEIRS = { type: 'dashboard', name: 'showcase_theirs' };

        it('keeps the package and the item, is named, and what the install wrote is put back', async () => {
            const h = await mount(dir, { save: failAtDashboard, addedByOthers: async () => [THEIRS], undo: { removed: [VIEW] } });
            const { message, details } = (await h.install(exportedPair())).payload.error;
            expect(h.deletePackage).not.toHaveBeenCalled();
            expect(h.undo).toHaveBeenCalledTimes(1);
            expect(message).toContain("it stays, because somebody added dashboard 'showcase_theirs' to it in the meantime");
            expect(message).not.toContain('was removed again');
            expect(details.addedMeanwhile).toEqual([THEIRS]);
        });

        it('keeps them after a refused check as well', async () => {
            const h = await mount(dir, { judge: () => ({ error: refusal }), addedByOthers: async () => [THEIRS] });
            const { message, details } = (await h.install(exportedPair())).payload.error;
            expect(h.deletePackage).not.toHaveBeenCalled();
            expect(message).toContain('No item of the file was written.');
            expect(message).toContain("somebody added dashboard 'showcase_theirs' to it in the meantime");
            expect(message).not.toContain('Nothing was changed');
            expect(details.addedMeanwhile).toEqual([THEIRS]);
        });

        it('is never deleted unseen: a package whose items cannot be read stays, and that is said and logged', async () => {
            for (const failing of [{ save: failAtDashboard }, { judge: () => ({ error: refusal }) }]) {
                const h = await mount(dir, { ...failing, addedByOthers: async () => { throw new Error('connect ECONNREFUSED 10.0.0.7'); }, undo: { removed: [VIEW] } });
                const { payload } = await h.install(exportedPair());
                expect(h.deletePackage).not.toHaveBeenCalled();
                expect(payload.error.message).toContain('what it holds could not be read');
                expect(JSON.stringify(payload)).not.toContain('10.0.0.7');
                expect(h.logger.error).toHaveBeenCalledWith(expect.stringContaining('was NOT fully removed'));
            }
        });

        it('a package that was here before is not asked about: what others put in it is theirs', async () => {
            const addedByOthers = vi.fn(async () => [THEIRS]);
            const h = await mount(dir, { ensure: existingPair, save: failAtDashboard, addedByOthers, undo: { restored: [VIEW] } });
            expect((await h.install(exportedPair())).payload.error.details).not.toHaveProperty('addedMeanwhile');
            expect(addedByOthers).not.toHaveBeenCalled();
        });
    });

    it.each([
        ['changed an item', async () => [VIEW]],
        ['may have changed one (the read fails)', async () => { throw new Error('locked'); }],
    ])('[#44074] a pair this install created is taken back item by item when somebody %s, and stays only with what was left', async (_what, keptItems) => {
        const left = await mount(dir, {
            save: failAtDashboard, keptItems, undo: { notUndone: [{ ...VIEW, reason: 'changed_since', existedBefore: false }] },
        });
        const kept = (await left.install(exportedPair())).payload.error;
        expect(kept.message).toContain('it stays, because it holds what was left');
        expect(left.deletePackage).not.toHaveBeenCalled();

        const none = await mount(dir, { save: failAtDashboard, keptItems, undo: { removed: [VIEW] } });
        expect((await none.install(exportedPair())).payload.error.message).toContain('was removed again');
        expect(none.deletePackage).toHaveBeenCalledTimes(1);
    });

    it('logs at error when the created pair cannot be fully removed', async () => {
        const h = await mount(dir, { save: async () => { throw refusal; } });
        h.deletePackage.mockResolvedValueOnce({ success: false, deletedCount: 0, failedCount: 1 });
        const res = await h.install(exportedPair());
        expect(res.status).toBe(422);
        expect(res.payload.error.message).toContain('could NOT be fully removed');
        expect(h.logger.error).toHaveBeenCalledWith(expect.stringContaining('was NOT fully removed'));
    });
});

describe('install-local — a pair already read-only here is refused before the ensure door', () => {
    it('ledgered as code by an earlier install: names the uninstall and the restart', async () => {
        const h = await mount(dir, { ledgered: exportedPair(), codePackages: [PAIR], packages: { [PAIR]: { manifest: exportedPair({ scope: 'cloud' }) } } });
        const res = await h.install(exportedPair());
        expect(res.status).toBe(409);
        expect(res.payload.error.code).toBe('RESOURCE_CONFLICT');
        expect(res.payload.error.message).toContain(`DELETE ${ROUTE}/${PAIR}`);
        expect(res.payload.error.message).toContain('restart this runtime');
        expect(h.ensureCustomizationPackage).not.toHaveBeenCalled();
        expect(h.saveMetaItem).not.toHaveBeenCalled();
        expect(h.register).not.toHaveBeenCalled();
    });

    it('uninstalled, but still registered as code until a restart: names the restart', async () => {
        const h = await mount(dir, { codePackages: [PAIR] });
        const res = await h.install(exportedPair());
        expect(res.status).toBe(409);
        expect(res.payload.error.message).toContain('stays in this runtime until it restarts');
        expect(h.ensureCustomizationPackage).not.toHaveBeenCalled();
        expectNoCodeInstall(h);
    });

    it('uninstalled, then recorded by its ensure door before a restart: still names the restart', async () => {
        const h = await mount(dir, {
            codePackages: [PAIR],
            packages: { [PAIR]: { manifest: { id: PAIR, namespace: 'showcase_custom', dependencies: { [BASE]: '^0' } } } },
        });
        const res = await h.install(exportedPair());
        expect(res.status).toBe(409);
        expect(res.payload.error.message).toContain('stays in this runtime until it restarts');
        expect(h.ensureCustomizationPackage).not.toHaveBeenCalled();
    });

    it('provided read-only by this runtime\'s code or an installed app', async () => {
        const h = await mount(dir, { packages: { [PAIR]: { manifest: exportedPair({ scope: 'cloud' }) } } });
        const res = await h.install(exportedPair());
        expect(res.status).toBe(409);
        expect(res.payload.error.message).toContain('is provided read-only here');
        expect(h.ensureCustomizationPackage).not.toHaveBeenCalled();
        expectNoCodeInstall(h);
    });
});

describe('install-local — a pair install refused before any write', () => {
    it('relays the ensure door\'s refusal with its own status and code', async () => {
        const h = await mount(dir, {
            ensure: async () => {
                throw Object.assign(new Error(`Package '${BASE}' is writable: customize it directly.`), { statusCode: 409, code: 'RESOURCE_CONFLICT' });
            },
        });
        const res = await h.install(exportedPair());
        expect(res.status).toBe(409);
        expect(res.payload.error.message).toContain('customize it directly');
        expect(h.saveMetaItem).not.toHaveBeenCalled();
        expectNoCodeInstall(h);
    });

    it('refuses a body with no item form, naming each key', async () => {
        const h = await mount(dir);
        const res = await h.install(exportedPair({ functions: [{ name: 'showcase_run', handler: 'x' }] }));
        expect(res.status).toBe(422);
        expect(res.payload.error.details.problems).toEqual([
            '`functions` is not part of a paired customization package: its items are written as stored items of the pair, and this key has no item form',
        ]);
        expect(h.ensureCustomizationPackage).not.toHaveBeenCalled();
        expectNoCodeInstall(h);
    });

    // [ADR-0168 D3.3] An adjustment of an app's permission set is written only
    // in Setup: a pair body carrying any is refused whole, before the ensure
    // door and before any save, naming each set and Setup.
    it('refuses a pair carrying permission extensions, naming each set and Setup; nothing is written', async () => {
        const h = await mount(dir);
        const res = await h.install(exportedPair({
            permissionExtensions: [{ extend: 'showcase_member_default', package: BASE, objects: { showcase_inquiry: { allowDelete: true } } }],
        }));
        expect(res.status).toBe(422);
        expect(res.payload.error.code).toBe('VALIDATION_ERROR');
        expect(res.payload.error.details.problems).toHaveLength(1);
        expect(res.payload.error.details.problems[0]).toContain("('showcase_member_default')");
        expect(res.payload.error.details.problems[0]).toContain('Setup → Permission sets');
        expect(h.ensureCustomizationPackage).not.toHaveBeenCalled();
        expect(h.saveMetaItem).not.toHaveBeenCalled();
        expectNoCodeInstall(h);
    });

    // [ADR-0168 D3.2] …and so is an adjustment of an app's position.
    it('refuses a pair carrying position extensions, naming each position and Setup; nothing is written', async () => {
        const h = await mount(dir);
        const res = await h.install(exportedPair({
            positionExtensions: [{ extend: 'showcase_member', addSets: [{ name: 'showcase_contributor' }] }],
        }));
        expect(res.status).toBe(422);
        expect(res.payload.error.code).toBe('VALIDATION_ERROR');
        expect(res.payload.error.details.problems).toHaveLength(1);
        expect(res.payload.error.details.problems[0]).toContain("('showcase_member')");
        expect(res.payload.error.details.problems[0]).toContain('Setup → Positions');
        expect(h.ensureCustomizationPackage).not.toHaveBeenCalled();
        expect(h.saveMetaItem).not.toHaveBeenCalled();
        expectNoCodeInstall(h);
    });

    it('refuses a pair manifest the ensure door would not write', async () => {
        const h = await mount(dir);
        const res = await h.install(exportedPair({ dependencies: {} }));
        expect(res.status).toBe(400);
        expect(res.payload.error.code).toBe('PLUGIN_MANIFEST_INVALID');
        expect(res.payload.error.message).toContain(`a dependency on '${BASE}'`);
        expect(h.ensureCustomizationPackage).not.toHaveBeenCalled();
    });

    it('refuses a pair carried inside a multi-package artifact', async () => {
        const h = await mount(dir);
        const res = await h.install({
            id: 'com.example.bundle', namespace: 'bundle', version: '1.0.0', name: 'Bundle',
            type: 'app',
            packages: [{
                manifest: { id: PAIR, type: 'app', name: 'Showcase (custom)', version: '0.1.0', namespace: 'showcase_custom', dependencies: { [BASE]: '^0' } },
            }],
        });
        expect(res.status).toBe(422);
        expect(res.payload.error.details.pairs).toEqual([PAIR]);
        expect(h.ensureCustomizationPackage).not.toHaveBeenCalled();
        expectNoCodeInstall(h);
    });

    it('answers 503 on a runtime whose protocol has no pair doors', async () => {
        const h = await mount(dir, { noDoors: true });
        const res = await h.install(exportedPair());
        expect(res.status).toBe(503);
        expect(res.payload.error.code).toBe('SERVICE_UNAVAILABLE');
        expectNoCodeInstall(h);
    });
});

describe('[#30326] a pair install the handshake admitted unchecked says so in its answer', () => {
    it('a pair export with no engines.protocol answers `protocolCheckSkipped` reason `no-range`', async () => {
        const h = await mount(dir);
        const res = await h.install(exportedPair());
        expect(res.status, JSON.stringify(res.payload)).toBe(200);
        const { message, ...machine } = res.payload.data.protocolCheckSkipped;
        expect(machine).toEqual({ reason: 'no-range', packageId: PAIR, protocolVersion: PROTOCOL_VERSION });
        expect(message).toContain(`'${PAIR}'`);
    });

    it(`control: a pair export that declares ^${PROTOCOL_MAJOR} answers no \`protocolCheckSkipped\` key`, async () => {
        const h = await mount(dir);
        const res = await h.install(exportedPair({ engines: { protocol: `^${PROTOCOL_MAJOR}` } }));
        expect(res.status, JSON.stringify(res.payload)).toBe(200);
        expect(Object.keys(res.payload.data)).not.toContain('protocolCheckSkipped');
    });
});

/**
 * [#40333, ADR-0146 D3 merge questions 18, 20–22] install-local of the
 * ORGANIZATION CUSTOMIZATION PACKAGE's export: its items are written into this
 * deployment's one such package through the save door — never registered as
 * code, never deleted — and a body carrying another type is refused whole.
 */
describe('install-local — the organization customization package is installed into the deployment\'s own', () => {
    /** What `GET /packages/com.objectstack.organization-customization/export` writes: no `type`, no `scope`. */
    function exportedOrg(extra: Record<string, unknown> = {}): Record<string, unknown> {
        return {
            positions: [{ name: 'sales_rep', label: 'Sales rep' }],
            permissions: [{ name: 'sales_read', label: 'Sales read', objects: {} }],
            id: ORG,
            name: 'Organization customization',
            version: '0.1.0',
            namespace: ORG_NS,
            ...extra,
        };
    }

    function expectNoOrgCodeInstall(h: Awaited<ReturnType<typeof mount>>) {
        expect(h.register).not.toHaveBeenCalled();
        expect(h.syncSchemas).not.toHaveBeenCalled();
        expect(h.ledgerHas(ORG)).toBe(false);
        expect(h.deletePackage).not.toHaveBeenCalled();
    }

    it('writes permission sets, then positions, through the save door into the ensured package; nothing as code', async () => {
        const h = await mount(dir);
        const res = await h.install(exportedOrg());
        expect(res.status).toBe(200);
        expect(h.ensureOrganizationCustomizationPackage).toHaveBeenCalledWith({});
        expect(h.ensureCustomizationPackage).not.toHaveBeenCalled();
        expect(h.saveMetaItem.mock.calls.map(([r]: any[]) => r)).toEqual([
            { type: 'permission', name: 'sales_read', mode: 'publish', packageId: ORG, inheritedGrantObjects: [], requestObjectExtensions: [], actor: INSTALLER, item: { name: 'sales_read', label: 'Sales read', objects: {} } },
            { type: 'position', name: 'sales_rep', mode: 'publish', packageId: ORG, inheritedGrantObjects: [], requestObjectExtensions: [], actor: INSTALLER, item: { name: 'sales_rep', label: 'Sales rep' } },
        ]);
        expect(res.payload.data).toMatchObject({
            manifestId: ORG,
            version: '0.1.0',
            organizationCustomization: { packageId: ORG, namespace: ORG_NS, created: true, writable: true },
            writtenCount: 2,
        });
        expect(res.payload.data).not.toHaveProperty('customizationPair');
        expectNoOrgCodeInstall(h);
    });

    it('[#42766] writes a shared view after the permission sets and the positions, whatever the body lists first', async () => {
        const h = await mount(dir);
        const view = { name: 'sys_user.active_people', object: 'sys_user', viewKind: 'list', label: 'Active people', config: { type: 'grid', columns: ['name'] } };
        const { id, name, version, namespace, ...items } = exportedOrg();
        const res = await h.install({ viewItems: [view], ...items, id, name, version, namespace });
        expect(res.status).toBe(200);
        expect(h.saveMetaItem.mock.calls.map(([request]: any[]) => `${request.type}/${request.name}`))
            .toEqual(['permission/sales_read', 'position/sales_rep', 'view/sys_user.active_people']);
        expectNoOrgCodeInstall(h);
    });

    it('into a package that already exists: created false, and nothing it holds is deleted', async () => {
        const h = await mount(dir, { ensureOrg: async () => ({ packageId: ORG, namespace: ORG_NS, created: false, writable: true }) });
        const res = await h.install(exportedOrg({ positions: [] }));
        expect(res.status).toBe(200);
        expect(res.payload.data.organizationCustomization).toMatchObject({ created: false });
        expect(h.saveMetaItem).toHaveBeenCalledTimes(1);
        expectNoOrgCodeInstall(h);
    });

    it('a body carrying any other type is refused whole, every such item named; nothing ensured or written', async () => {
        const h = await mount(dir);
        const res = await h.install(exportedOrg({
            reports: [{ name: 'rep_report', label: 'Reps by region' }],
            dashboards: [{ name: 'rep_board', label: 'Reps', widgets: [] }],
        }));
        expect(res.status).toBe(422);
        expect(res.payload.error.code).toBe('VALIDATION_ERROR');
        expect(res.payload.error.message).toMatch(/takes positions, permission sets, views, object extensions and translations of Users and Organizations only/);
        expect(res.payload.error.message).toContain("dashboard 'rep_board'");
        expect(res.payload.error.details.problems).toHaveLength(2);
        expect(h.ensureOrganizationCustomizationPackage).not.toHaveBeenCalled();
        expect(h.saveMetaItem).not.toHaveBeenCalled();
        expectNoOrgCodeInstall(h);
    });

    it('[ADR-0146 D3, 2026-12-29] its translations are written last, one item per object and language under the name Studio gives a rename', async () => {
        const h = await mount(dir, { heldTranslations: [] });
        const res = await h.install(exportedOrg({
            translations: [
                { 'zh-CN': { objects: { sys_user: { fields: { name: { label: '旧名' }, email: { label: '邮件' } } } } } },
                { 'zh-CN': { objects: { sys_user: { fields: { name: { label: '姓名甲' } } }, sys_organization: { label: '公司' } } } },
            ],
        }));
        expect(res.status, JSON.stringify(res.payload)).toBe(200);
        expect(h.saveMetaItem.mock.calls.map(([request]: any[]) => `${request.type}/${request.name}`)).toEqual([
            'permission/sales_read', 'position/sales_rep',
            'translation/sys_user_fields_zh_cn', 'translation/sys_organization_fields_zh_cn',
        ]);
        expect(h.saveMetaItem.mock.calls.slice(2).map(([request]: any[]) => request.item)).toEqual([
            { name: 'sys_user_fields_zh_cn', locale: 'zh-CN', objects: { sys_user: { fields: { name: { label: '姓名甲' }, email: { label: '邮件' } } } } },
            { name: 'sys_organization_fields_zh_cn', locale: 'zh-CN', objects: { sys_organization: { label: '公司' } } },
        ]);
        expectNoOrgCodeInstall(h);
    });

    describe('a held translation the file writes over: what is lost is named', () => {
        const words = (fields: Record<string, string>) =>
            ({ sys_user: { fields: Object.fromEntries(Object.entries(fields).map(([field, label]) => [field, { label }])) } });
        const heldWords = [
            { name: 'sys_user_fields_zh_cn', locale: 'zh-CN', objects: words({ name: '名字', email: '邮件' }) },
            { name: 'sys_organization_fields_zh_cn', locale: 'zh-CN', objects: { sys_organization: { label: '公司' } } },
        ];
        const file = (fields: Record<string, string>) => exportedOrg({ translations: [{ 'zh-CN': { objects: words(fields) } }] });
        const NOTE = "The install removes 1 translated text(s) '" + ORG + "' held here that its file does not carry: translation "
            + "'sys_user_fields_zh_cn' (sys_user.fields.email.label '邮件'). The file's translations take the place of the ones held here whole, so "
            + 'readers of the language see what another translation gives, or the text itself. Save a text again to have it back.';

        it('the text the file does not carry; not the one it words another way, nor an item it does not write', async () => {
            const h = await mount(dir, { heldTranslations: heldWords });
            const res = await h.install(file({ name: '姓名' }));
            expect(res.status, JSON.stringify(res.payload)).toBe(200);
            expect(res.payload.data.replacedTexts).toEqual([{
                type: 'translation', name: 'sys_user_fields_zh_cn', locale: 'zh-CN', removed: [{ key: 'sys_user.fields.email.label', held: '邮件' }],
            }]);
            expect(res.payload.data.replacedTextsNote).toBe(NOTE);
            expect(h.logger.warn.mock.calls.filter(([m]: any[]) => String(m).includes(NOTE))).toHaveLength(1);
        });

        it('CONTROL: a file that carries every held text adds no key and logs no line', async () => {
            const h = await mount(dir, { heldTranslations: heldWords });
            const res = await h.install(file({ name: '姓名', email: '电邮', phone: '电话' }));
            expect(res.status).toBe(200);
            expect(res.payload.data).not.toHaveProperty('replacedTexts');
            expect(res.payload.data).not.toHaveProperty('replacedTextsNote');
            expect(h.logger.warn.mock.calls.filter(([m]: any[]) => String(m).includes('translated text(s)'))).toEqual([]);
        });

        it('an item held under that name for another language loses every text, the same key too', async () => {
            const h = await mount(dir, { heldTranslations: [{ name: 'sys_user_fields_zh_cn', locale: 'ja-JP', objects: words({ name: '氏名' }) }] });
            const res = await h.install(file({ name: '姓名' }));
            expect(res.payload.data.replacedTexts).toEqual([{
                type: 'translation', name: 'sys_user_fields_zh_cn', locale: 'ja-JP', removed: [{ key: 'sys_user.fields.name.label', held: '氏名' }],
            }]);
        });

        it('a write that fails after it names it too; one that fails before it does not', async () => {
            const failAt = (name: string) => async (request: any) => {
                if (request.name === name) throw new RefusedItem('No.');
                return { success: true };
            };
            const both = exportedOrg({ translations: [{ 'zh-CN': { objects: { ...words({ name: '姓名' }), sys_organization: { label: '公司' } } } }] });
            const after = await mount(dir, { heldTranslations: heldWords, save: failAt('sys_organization_fields_zh_cn') });
            expect((await after.install(both)).payload.error.details).toMatchObject({
                replacedTexts: [{ name: 'sys_user_fields_zh_cn' }], replacedTextsNote: NOTE,
            });
            expect(after.logger.error.mock.calls.some(([m]: any[]) => String(m).includes(NOTE))).toBe(true);
            const before = await mount(dir, { heldTranslations: heldWords, save: failAt('sys_user_fields_zh_cn') });
            expect((await before.install(both)).payload.error.details).not.toHaveProperty('replacedTexts');
        });
    });

    it.each([
        ['beside its objects', { objects: { sys_user: { label: '同事' } } }, ['sys_user_fields_zh_cn']],
        ['beside no object', { objects: {} }, ['org_customization_zh_cn']],
    ])('an `overrides` of a hand-edited file %s reaches the save door, which refuses one here', async (_what, data, names) => {
        const h = await mount(dir, { heldTranslations: [] });
        await h.install(exportedOrg({ translations: [{ 'zh-CN': { ...data, overrides: { package: BASE } } }] }));
        const asked = judge.mock.calls.map(([, request]: any[]) => request).filter((request: any) => request.type === 'translation');
        expect(asked.map((request: any) => request.name)).toEqual(names);
        for (const request of asked) expect(request.item.overrides).toEqual({ package: BASE });
    });

    it('[ADR-0146 D3, 2026-12-29] a translation naming anything else refuses the body whole; nothing ensured or written', async () => {
        const h = await mount(dir);
        const res = await h.install(exportedOrg({ translations: [{ 'zh-CN': { objects: { sys_user: { label: '同事' }, crm_lead: { label: '线索' } } } }] }));
        expect(res.status).toBe(422);
        expect(res.payload.error.details.problems).toEqual([expect.stringMatching(/^`translations\.zh-CN`: Cannot install translation .*`objects\.crm_lead`/)]);
        expect(h.ensureOrganizationCustomizationPackage).not.toHaveBeenCalled();
        expect(h.saveMetaItem).not.toHaveBeenCalled();
    });

    it('a manifest its ensure door would not write is refused 400, naming what differs; nothing written', async () => {
        const h = await mount(dir);
        const res = await h.install(exportedOrg({ name: 'Renamed', description: 'ours' }));
        expect(res.status).toBe(400);
        expect(res.payload.error.code).toBe('PLUGIN_MANIFEST_INVALID');
        expect(res.payload.error.message).toMatch(/`description`.*`name`|`name`.*`description`/);
        expect(h.ensureOrganizationCustomizationPackage).not.toHaveBeenCalled();
        expect(h.saveMetaItem).not.toHaveBeenCalled();
    });

    it('the id without its namespace is refused by the reserved-marker step, naming the namespace it is admitted with', async () => {
        const h = await mount(dir);
        const res = await h.install(exportedOrg({ namespace: undefined }));
        expect(res.status).toBe(400);
        expect(res.payload.error.code).toBe('INVALID_REQUEST');
        expect(res.payload.error.message).toContain("namespace: 'org_customization'");
        expect(h.saveMetaItem).not.toHaveBeenCalled();
        expectNoOrgCodeInstall(h);
    });

    it('an unmanaged copy, a dry run and a multi-package artifact carrying it are refused before any write', async () => {
        for (const [body, status] of [
            [{ manifest: exportedOrg({ installModes: ['managed', 'unmanaged'] }), installMode: 'unmanaged' }, 400],
            [{ manifest: exportedOrg(), dryRun: true }, 400],
            [{ manifest: { id: 'com.acme.suite', name: 'Suite', version: '1.0.0', packages: [{ manifest: exportedOrg() }] } }, 422],
        ] as const) {
            const h = await mount(dir);
            const res = await h.installWith(body as any);
            expect(res.status, JSON.stringify(body).slice(0, 60)).toBe(status);
            expect(h.ensureOrganizationCustomizationPackage).not.toHaveBeenCalled();
            expect(h.saveMetaItem).not.toHaveBeenCalled();
            expect(h.register).not.toHaveBeenCalled();
        }
    });

    // [#42515] Only a write that fails after the check passed: a holder
    // assigned in between, a store that failed.
    it('a save refused after the check passed answers failure with its code and what was written; the package is kept', async () => {
        const h = await mount(dir, {
            save: async (request: any) => {
                if (request.type === 'position') {
                    throw Object.assign(new Error('Position name taken by another package.'), { status: 409, code: 'RESOURCE_CONFLICT' });
                }
                return { success: true };
            },
        });
        const res = await h.install(exportedOrg());
        expect(res.status).toBe(409);
        expect(res.payload.error.code).toBe('RESOURCE_CONFLICT');
        expect(res.payload.error.message).toMatch(/The package is kept/);
        expect(res.payload.error.details).toMatchObject({
            failed: { type: 'position', name: 'sales_rep' },
            written: [{ type: 'permission', name: 'sales_read' }],
            notWritten: [],
        });
        expectNoOrgCodeInstall(h);
    });

    describe('[#42515] is checked whole before anything is written', () => {
        const refusal = (message: string, status = 422, code = 'INVALID_METADATA') => Object.assign(new Error(message), { status, code });
        const grantFinding = (set: string, object: string) => `Permission '${set}' grants on object '${object}' which is not defined in objects`;
        const unknownGrant = (set: string, objects: string[]) => ({
            // As the save words it: one finding per object, the sentence quoting the first three.
            error: Object.assign(
                refusal(`permission/${set} failed spec validation: ${objects.slice(0, 3).map((o) => grantFinding(set, o)).join('; ')}`
                    + (objects.length > 3 ? ` (+${objects.length - 3} more)` : '')),
                { issues: objects.map((o) => ({ path: `objects.${o}`, message: grantFinding(set, o), code: 'custom' })) },
            ),
            missingGrantObjects: objects,
            missingGrantObjectsAlone: true,
        });
        const threeSets = () => exportedOrg({
            permissions: [
                { name: 'plain', label: 'Plain', objects: {} },
                { name: 'on_project', label: 'On project', objects: { app_project: { allowRead: true }, app_task: { allowRead: true } } },
                { name: 'on_task', label: 'On task', objects: { app_task: { allowRead: true } } },
            ],
        });
        const refuseGrants = (request: any) => (request.name === 'on_project'
            ? unknownGrant('on_project', ['app_project', 'app_task'])
            : request.name === 'on_task' ? unknownGrant('on_task', ['app_task']) : undefined);
        const existing = async () => ({ packageId: ORG, namespace: ORG_NS, created: false, writable: true });

        it('one 422 lists every refused set with every object missing here; no item is saved', async () => {
            const h = await mount(dir, { judge: refuseGrants, ensureOrg: existing });
            const res = await h.install(threeSets());
            expect(res.status).toBe(422);
            const { code, message, details } = res.payload.error;
            expect(code).toBe('INVALID_METADATA');
            expect(details).toEqual({
                refused: [
                    { type: 'permission', name: 'on_project', path: 'permissions[1]', code: 'INVALID_METADATA', message: expect.any(String), missingObjects: ['app_project', 'app_task'] },
                    { type: 'permission', name: 'on_task', path: 'permissions[2]', code: 'INVALID_METADATA', message: expect.any(String), missingObjects: ['app_task'] },
                ],
            });
            expect(message).toContain('2 of its 4 items cannot be saved here');
            expect(message).toContain("permission 'on_project' grants on objects this environment does not have: app_project, app_task.");
            expect(message).toContain("permission 'on_task' grants on an object this environment does not have: app_task.");
            expect(message).toContain('Nothing was installed or written.');
            // Both ways out.
            expect(message).toMatch(/Install the app .* and install this package again, or take the named permission sets, or their grants .*, out of the file\./);
            expect(h.saveMetaItem).not.toHaveBeenCalled();
            expectNoOrgCodeInstall(h);
        });

        it('every item is asked, permission sets first, as it would be saved', async () => {
            const h = await mount(dir, { judge: refuseGrants });
            await h.install(threeSets());
            expect(judge.mock.calls.map(([, request]) => [request.type, request.name])).toEqual([
                ['permission', 'plain'], ['permission', 'on_project'], ['permission', 'on_task'], ['position', 'sales_rep'],
            ]);
            expect(judge.mock.calls[0][1]).toEqual({
                type: 'permission', name: 'plain', mode: 'publish', packageId: ORG, inheritedGrantObjects: [], requestObjectExtensions: [], actor: INSTALLER,
                item: { name: 'plain', label: 'Plain', objects: {} },
            });
        });

        it('a refusal that is not about objects keeps its own code and sentence, beside the missing objects of another item', async () => {
            const h = await mount(dir, {
                ensureOrg: existing,
                judge: (request) => (request.type === 'position'
                    ? { error: refusal("Cannot create position 'sales_rep': assignments already name it.", 409, 'RESOURCE_CONFLICT') }
                    : unknownGrant('sales_read', ['app_task'])),
            });
            const res = await h.install(exportedOrg());
            expect(res.status).toBe(422);
            expect(res.payload.error.code).toBe('INVALID_METADATA');
            expect(res.payload.error.details.refused.map((r: any) => [r.name, r.code, r.missingObjects])).toEqual([
                ['sales_read', 'INVALID_METADATA', ['app_task']],
                ['sales_rep', 'RESOURCE_CONFLICT', undefined],
            ]);
            expect(res.payload.error.message).toContain("position 'sales_rep': Cannot create position 'sales_rep': assignments already name it.");
            expect(res.payload.error.message).toContain('Correct the other named problems in the file');
            expect(h.saveMetaItem).not.toHaveBeenCalled();
        });

        it('a set refused for another reason still lists its missing objects', async () => {
            const h = await mount(dir, {
                judge: (request) => (request.type === 'permission'
                    ? { error: refusal('Its name is not its address.', 400, 'VALIDATION_ERROR'), missingGrantObjects: ['app_task'] } : undefined),
            });
            const res = await h.install(exportedOrg());
            expect(res.payload.error.message).toContain(
                "permission 'sales_read': Its name is not its address. Also, permission 'sales_read' grants on an object this environment does not have: app_task.");
            // Both problems have their way out: installing the app alone would meet the other one.
            expect(res.payload.error.message).toMatch(/Install the app .* out of the file\. Correct the other named problems in the file/);
        });

        it('a malformed grant on a missing object is said in the save\'s own words, beside the missing object', async () => {
            const h = await mount(dir, {
                judge: (request) => (request.type === 'permission' ? {
                    error: Object.assign(refusal("permission/sales_read failed spec validation: objects.app_task: Unrecognized key 'allowReed'."), {
                        issues: [{ path: 'objects.app_task', message: "Unrecognized key 'allowReed'", code: 'unrecognized_keys' }],
                    }),
                    missingGrantObjects: ['app_task'],
                } : undefined),
            });
            const { message } = (await h.install(exportedOrg())).payload.error;
            expect(message).toContain("Unrecognized key 'allowReed'. Also, permission 'sales_read' grants on an object this environment does not have: app_task.");
            expect(message).toContain('Correct the other named problems in the file');
        });

        it('a set refused for its missing objects alone names them once, however many, and offers no other correction', async () => {
            const objects = ['app_a', 'app_b', 'app_c', 'app_d', 'app_e'];
            const h = await mount(dir, { judge: (request) => (request.type === 'permission' ? unknownGrant('sales_read', objects) : undefined) });
            const { message, details } = (await h.install(exportedOrg())).payload.error;
            expect(message).toContain("permission 'sales_read' grants on objects this environment does not have: app_a, app_b, app_c, app_d, app_e.");
            expect(message.split('app_a')).toHaveLength(2);
            expect(message).not.toContain('Correct the');
            expect(details.refused[0].missingObjects).toEqual(objects);
        });

        it('a package the ensure door had to create stays, empty, and the answer says so', async () => {
            const h = await mount(dir, { judge: refuseGrants });
            const res = await h.install(threeSets());
            expect(res.status).toBe(422);
            expect(res.payload.error.message).toContain('No object extension, permission set, position, view or translation was written.');
            expect(res.payload.error.message).toContain('it was created and is empty');
            expect(res.payload.error.message).not.toContain('Nothing was installed or written');
            expect(h.deletePackage).not.toHaveBeenCalled();
        });

        it('a check that itself fails answers that status, names no item, and writes nothing', async () => {
            const h = await mount(dir, { ensureOrg: existing, judge: () => ({ error: refusal('connection lost', 503, 'SERVICE_UNAVAILABLE') }) });
            const res = await h.install(exportedOrg());
            expect(res.status).toBe(503);
            expect(res.payload.error.message).toMatch(/could not be checked.*Nothing was installed or written\./);
            expect(res.payload.error.message).not.toContain('connection lost');
            expect(res.payload.error.details).toBeUndefined();
            expect(h.logger.error).toHaveBeenCalledWith(expect.stringContaining('connection lost'));
            expect(h.saveMetaItem).not.toHaveBeenCalled();
        });

        it('the objects the platform\'s own sets grant on here are stated to the check and to every save', async () => {
            const h = await mount(dir, { platformSets: { member_default: ['sys_comment', '*'], guest_portal: ['sys_file', 'sys_comment'] } });
            const res = await h.install(exportedOrg());
            expect(res.status).toBe(200);
            for (const requests of [judge.mock.calls.map(([, r]) => r), h.saveMetaItem.mock.calls.map(([r]: any[]) => r)]) {
                expect(requests.map((r: any) => r.inheritedGrantObjects)).toEqual([['sys_comment', 'sys_file'], ['sys_comment', 'sys_file']]);
            }
        });

        it('the object extensions of the file are stated together to the check and to every save', async () => {
            const h = await mount(dir);
            const extensions = [{ extend: 'sys_user', fields: { points__c: { type: 'number', label: 'Points' } } }, { extend: 'sys_organization', label: 'Company' }];
            const res = await h.install(exportedOrg({ objectExtensions: extensions }));
            expect(res.status).toBe(200);
            const checked = judge.mock.calls.map(([, r]) => r);
            const saved = h.saveMetaItem.mock.calls.map(([r]: any[]) => r);
            expect(saved.map((r: any) => r.type)).toEqual(expect.arrayContaining(['object_extension', 'permission', 'position']));
            for (const requests of [checked, saved]) {
                expect(requests.length).toBeGreaterThan(0);
                for (const r of requests as any[]) {
                    expect(r.requestObjectExtensions.map((e: any) => e.extend), `${r.type} '${r.name}'`).toEqual(['sys_user', 'sys_organization']);
                    // The file replaces the extensions held here: the save door is not to ask about a field it drops.
                    expect(r.force, `${r.type} '${r.name}'`).toBe(r.type === 'object_extension' ? true : undefined);
                }
            }
        });
    });

    it('a runtime without the ensure door answers 503 before any write', async () => {
        const h = await mount(dir, { noDoors: true });
        const res = await h.install(exportedOrg());
        expect(res.status).toBe(503);
        expectNoOrgCodeInstall(h);
    });
});

// [S43, ruling A] A pair made on a newer version of the app names content the
// version installed here does not have. It is refused as before, never held
// dormant, and the refusal now says why: the installed version, the version
// the row was made on when it records one, what is missing, and to upgrade the
// app first. Over a REAL engine: the app is registered through ObjectQL's own
// `manifest` service, the door reads the real `SchemaRegistry`, and each item
// is judged by the real protocol's object-extension gate (the save door's).
describe('[S43] install-local — an adjustment naming content the installed app lacks is refused, naming the version gap', () => {
    const APP_BODY = {
        id: BASE, namespace: 'showcase', version: '4.0.0', name: 'Showcase', type: 'app',
        objects: [{ name: 'showcase_task', label: 'Task', fields: { title: { type: 'text', label: 'Title' } } }],
        permissions: [{ name: 'showcase_user', label: 'User', objects: { showcase_task: { allowRead: true } } }],
        positions: [{ name: 'showcase_rep', label: 'Rep', permissionSets: ['showcase_user'] }],
    };
    const kernels: ObjectKernel[] = [];
    afterEach(async () => {
        while (kernels.length) {
            const k = kernels.pop()!;
            if (k.getState() === 'running') await k.shutdown();
        }
    });

    async function mountReal() {
        const kernel = new ObjectKernel({ logger: { level: 'silent' }, gracefulShutdown: false } as never);
        kernels.push(kernel);
        await kernel.use(new ObjectQLPlugin());
        await kernel.bootstrap();
        const ql = kernel.getService<ObjectQL>('objectql');
        ql.registry.logLevel = 'silent';
        await kernel.getService<{ register(m: unknown): Promise<unknown> }>('manifest').register(APP_BODY);
        const gate = new ObjectStackProtocolImplementation(ql as never, () => new Map(), undefined) as unknown as {
            objectExtensionItemRefusal(type: string, item: unknown, name: string, binding: string): Error | undefined;
        };
        // The check asks the same gate, as the real judge does.
        judge.mockReset();
        judge.mockImplementation(async (_protocol: unknown, { type, name, item, packageId }: any) => {
            const error = gate.objectExtensionItemRefusal(type, item, name, packageId);
            return error ? { accepted: false, error, missingGrantObjects: [], missingGrantObjectsAlone: false } : { accepted: true };
        });
        standInSaves({ addedByOthers: async () => [] });
        const saved: Array<[string, string]> = [];
        const routes = new Map<string, Handler>();
        const rawApp = {
            get: (p: string, h: Handler) => routes.set(`GET ${p}`, h),
            post: (p: string, h: Handler) => routes.set(`POST ${p}`, h),
            delete: (p: string, h: Handler) => routes.set(`DELETE ${p}`, h),
        };
        const hooks = new Map<string, any>();
        const deletePackage = vi.fn(async () => ({ success: true, deletedCount: 0, failedCount: 0 }));
        const services: Record<string, any> = {
            manifest: { register: async () => undefined },
            auth: installerAuthService(INSTALLER),
            objectql: withInstallerGrants({
                registry: ql.registry,
                manifests: new Map(),
                syncSchemas: async () => undefined,
                convertPackageBodyForward: (body: unknown) => ql.convertPackageBodyForward(body),
            }, INSTALLER),
            protocol: {
                ensureCustomizationPackage: async () => ({ basePackageId: BASE, packageId: PAIR, created: true, writable: true }),
                // The save door's own judgement of an object extension, over the real registry.
                saveMetaItem: async ({ type, name, item, packageId }: any) => {
                    const refused = gate.objectExtensionItemRefusal(type, item, name, packageId);
                    if (refused) throw refused;
                    saved.push([type, name]);
                    return { success: true };
                },
                deletePackage,
            },
        };
        const ctx = {
            hook: (e: string, h: any) => hooks.set(e, h),
            getService: (name: string) => {
                if (name === 'http-server') return { getRawApp: () => rawApp };
                const svc = services[name];
                if (svc === undefined) throw new Error(`no ${name}`);
                return svc;
            },
            registerService: (name: string, svc: unknown) => { services[name] = svc; },
            logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
        };
        const plugin = new MarketplaceInstallLocalPlugin({ controlPlaneUrl: 'off', storageDir: dir });
        await plugin.start(ctx as any);
        await hooks.get('kernel:ready')?.();
        return { ql, saved, deletePackage, install: (manifest: unknown) => routes.get(`POST ${ROUTE}`)!(makeC({ manifest })) };
    }

    const pair = (extra: Record<string, unknown>) => ({ ...exportedPair(extra), dependencies: { [BASE]: '^4' }, dashboards: [], viewItems: [] });

    it('a permission set only 4.1.0 ships: refused before any write, naming 4.1.0, 4.0.0, the set and "upgrade the app first"', async () => {
        const h = await mountReal();
        const res = await h.install(pair({
            permissionExtensions: [{ extend: 'showcase_forecast_user', package: BASE, basedOn: '4.1.0', objects: { showcase_task: { allowExport: false } } }],
        }));
        expect(res.status).toBe(422);
        expect(res.payload.error.code).toBe('VALIDATION_ERROR');
        expect(res.payload.error.message).toContain('Setup → Permission sets');
        expect(res.payload.error.message).toContain('This customization was made on version 4.1.0 of the app; version 4.0.0 '
            + "is installed here and does not have 'showcase_forecast_user'. Upgrade the app first, to 4.1.0 or later.");
        expect(res.payload.error.details.versionGap).toMatchObject({
            installedVersion: '4.0.0', madeOnVersion: '4.1.0', key: 'messages.securityPairInstallVersionGapNewer',
            gaps: [{ type: 'permission_extension', name: 'showcase_forecast_user', missing: ['showcase_forecast_user'], basedOn: '4.1.0' }],
        });
        expect(h.saved).toEqual([]);
    });

    it('CONTROL: a permission set the installed app ships is refused for Setup only, with no version gap', async () => {
        const h = await mountReal();
        const res = await h.install(pair({
            permissionExtensions: [{ extend: 'showcase_user', package: BASE, basedOn: '4.1.0', objects: { showcase_task: { allowExport: false } } }],
        }));
        expect(res.status).toBe(422);
        expect(res.payload.error.message).toContain('Setup → Permission sets');
        expect(res.payload.error.message).not.toContain('Upgrade the app first');
        expect(res.payload.error.details).not.toHaveProperty('versionGap');
    });

    it('a position only a newer version ships (no recorded version): the refusal says 4.0.0 lacks it, and to upgrade first', async () => {
        const h = await mountReal();
        const res = await h.install(pair({ positionExtensions: [{ extend: 'showcase_manager', addSets: [{ name: 'showcase_user', package: BASE }] }] }));
        expect(res.status).toBe(422);
        expect(res.payload.error.message).toContain('Setup → Positions');
        expect(res.payload.error.message).toContain("The app version installed here (4.0.0) does not have 'showcase_manager', "
            + 'which this customization points at. Upgrade the app first, to a version that has it.');
        expect(res.payload.error.details.versionGap.key).toBe('messages.securityPairInstallVersionGapMissing');
    });

    it('CONTROL: a position the installed app ships is refused for Setup only, with no version gap', async () => {
        const h = await mountReal();
        const res = await h.install(pair({ positionExtensions: [{ extend: 'showcase_rep', addSets: [{ name: 'showcase_user', package: BASE }] }] }));
        expect(res.status).toBe(422);
        expect(res.payload.error.message).toContain('Setup → Positions');
        expect(res.payload.error.message).not.toContain('Upgrade the app first');
        expect(res.payload.error.details).not.toHaveProperty('versionGap');
    });

    it('a position adding another package\'s set, absent here: refused for Setup only — no version of the app ships it, so no gap', async () => {
        const h = await mountReal();
        const res = await h.install(pair({
            positionExtensions: [{ extend: 'showcase_rep', addSets: [{ name: 'helper_contributor', package: 'com.example.helper' }] }],
        }));
        expect(res.status).toBe(422);
        expect(res.payload.error.message).toContain('Setup → Positions');
        expect(res.payload.error.message).not.toContain('Upgrade the app first');
        expect(res.payload.error.details).not.toHaveProperty('versionGap');
    });

    it('an extension of an object the installed app lacks: the save door refuses it, and the answer names the gap', async () => {
        const h = await mountReal();
        const res = await h.install(pair({ objectExtensions: [{ extend: 'showcase_forecast', fields: { region__c: { type: 'text', label: 'Region' } } }] }));
        expect(res.status).toBe(400);
        expect(res.payload.error.code).toBe('VALIDATION_ERROR');
        expect(res.payload.error.message).toContain("no object named 'showcase_forecast' is registered");
        expect(res.payload.error.message).toContain("The app version installed here (4.0.0) does not have 'showcase_forecast'");
        expect(res.payload.error.message).toContain('Upgrade the app first');
        expect(res.payload.error.details.versionGap.gaps).toEqual([
            { type: 'object_extension', name: 'showcase_forecast', path: 'objectExtensions[0]', missing: ['showcase_forecast'] },
        ]);
        expect(res.payload.error.details.refused.map((r: any) => [r.type, r.name])).toEqual([['object_extension', 'showcase_forecast']]);
        expect(h.saved).toEqual([]);
        expect(h.deletePackage).toHaveBeenCalledTimes(1);
    });

    it('[#44074] among several refused items, the gap is told beside the item it belongs to', async () => {
        const h = await mountReal();
        const viaGate = judge.getMockImplementation()!;
        judge.mockImplementation(async (protocol: unknown, request: any) => (request.type === 'dashboard'
            ? { accepted: false, error: new RefusedItem('Dashboard refused.') } : viaGate(protocol, request)));
        const res = await h.install({
            ...pair({ objectExtensions: [{ extend: 'showcase_forecast', fields: { region__c: { type: 'text', label: 'Region' } } }] }),
            dashboards: [{ name: 'showcase_chart_gallery', label: 'Gallery (ours)' }],
        });
        const { message, details } = res.payload.error;
        expect(details.refused.map((r: any) => r.type)).toEqual(['object_extension', 'dashboard']);
        expect(message.indexOf('Upgrade the app first')).toBeGreaterThan(message.indexOf("object_extension 'showcase_forecast'"));
        expect(message.indexOf('Upgrade the app first')).toBeLessThan(message.indexOf("dashboard 'showcase_chart_gallery'"));
        expect(message.split('Upgrade the app first')).toHaveLength(2);
    });

    it('a patch on a field only 4.1.0 ships: refused at step 2e before any write, naming both versions, the field and "upgrade first"', async () => {
        const h = await mountReal();
        const res = await h.install(pair({
            objectExtensions: [{ extend: 'showcase_task', basedOn: '4.1.0', fieldPatches: { priority: { label: 'Urgency' } } }],
        }));
        expect(res.status).toBe(422);
        expect(res.payload.error.code).toBe('VALIDATION_ERROR');
        expect(res.payload.error.message).toContain('ADR-0146 D10');
        expect(res.payload.error.message).toContain('This customization was made on version 4.1.0 of the app; version 4.0.0 '
            + "is installed here and does not have 'showcase_task.priority'. Upgrade the app first, to 4.1.0 or later.");
        expect(res.payload.error.details.refusals).toHaveLength(1);
        expect(res.payload.error.details.versionGap).toEqual({
            installedVersion: '4.0.0',
            madeOnVersion: '4.1.0',
            gaps: [{ type: 'object_extension', name: 'showcase_task', path: 'objectExtensions[0]', missing: ['showcase_task.priority'], basedOn: '4.1.0' }],
            key: 'messages.securityPairInstallVersionGapNewer',
            params: { installed: '4.0.0', missing: "'showcase_task.priority'", madeOn: '4.1.0' },
            describe: 'This customization was made on version 4.1.0 of the app; version 4.0.0 is installed here and '
                + "does not have 'showcase_task.priority'. Upgrade the app first, to 4.1.0 or later.",
        });
        expect(h.saved).toEqual([]);
        expect(h.deletePackage).not.toHaveBeenCalled();
    });

    it('CONTROL: a patch on a field the installed app ships passes step 2e and is written, with no gap', async () => {
        const h = await mountReal();
        const res = await h.install(pair({
            objectExtensions: [{ extend: 'showcase_task', basedOn: '4.1.0', fieldPatches: { title: { label: 'Subject' } } }],
        }));
        expect(res.status, JSON.stringify(res.payload)).toBe(200);
        expect(h.saved).toEqual([['object_extension', 'showcase_task']]);
        expect(JSON.stringify(res.payload)).not.toContain('Upgrade the app first');
        expect(JSON.stringify(res.payload)).not.toContain('versionGap');
    });

    it('CONTROL: an extension of an object the installed app ships is written, with no gap', async () => {
        const h = await mountReal();
        const res = await h.install(pair({ objectExtensions: [{ extend: 'showcase_task', fields: { region__c: { type: 'text', label: 'Region' } } }] }));
        expect(res.status, JSON.stringify(res.payload)).toBe(200);
        expect(h.saved).toEqual([['object_extension', 'showcase_task']]);
        expect(JSON.stringify(res.payload)).not.toContain('Upgrade the app first');
    });
});
