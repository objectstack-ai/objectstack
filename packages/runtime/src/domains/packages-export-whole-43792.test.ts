// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#43792] `GET /packages/:id/export` carries every item a package holds, or
 * names it in `leftOut` with a reason.
 *
 * The door is the real dispatcher over a registry and protocol double:
 *
 *  - every metadata type a package may hold (the registry's own list, never a
 *    list written here) is in the answer or in `leftOut`;
 *  - seeds travel as `data` and translations as `translations`, from the
 *    package's record and from its authored items, with no key of the store;
 *  - every language of an email template travels, an override of one included
 *    in the pair's export only;
 *  - a `leftOut` entry holds a type, a count, a reason and names, and the names
 *    only for a caller who may read items of the type;
 *  - a failed read of one of these types refuses the export.
 *
 * The round trip onto a second server is the dogfood file
 * `package-export-whole-43792.dogfood.test.ts`.
 */
// Pays the dispatcher's own first load at collection, never inside a clocked case.
import '@objectstack/metadata';
import { describe, expect, it, vi } from 'vitest';
import { PackageExportManifestSchema } from '@objectstack/spec/api';
import { DEFAULT_METADATA_TYPE_REGISTRY } from '@objectstack/spec/kernel';
import { PLURAL_TO_SINGULAR } from '@objectstack/spec/shared';
import { HttpDispatcher } from '../http-dispatcher.js';
import { PACKAGE_EXPORT_TYPES, packageExportRouteOf } from '../package-export-content.js';

const APP = 'com.example.crm';
const PAIR = 'com.example.crm.custom';

const ctx = (executionContext: any): any => ({ request: {}, environmentId: 'platform', executionContext });
const holding = (caps: string[]) => ctx({ userId: 'u_1', isSystem: false, systemPermissions: caps });
const admin = () => holding(['setup.access', 'manage_platform_settings']);

type Items = Record<string, any[]>;

function make(items: Record<string, Items>, manifests: Record<string, any> = {}, over: any = {}) {
    const rows = Object.keys(items).map((id) => ({
        id, source: 'authored', enabled: true, manifest: { id, name: id, version: '1.0.0', ...manifests[id] },
    }));
    const registry = {
        getAllPackages: vi.fn(() => rows),
        getPackage: vi.fn((id: string) => rows.find((r) => r.id === id)),
        ...over.registry,
    };
    const protocol = {
        getMetaItemsPerPackage: vi.fn(async ({ type, packageId }: any) => {
            if (over.failing === type) throw new Error('overlay read failed');
            return { items: (items[packageId]?.[type] ?? []).map((it) => ({ ...it })) };
        }),
        getMetaItems: vi.fn(async () => ({ items: [] })),
        // The read `withheldMaps` compares a connector with: nothing withheld here.
        getMetaItemForExecution: vi.fn(async ({ name }: any) => ({ item: { name } })),
        getMetaTypes: vi.fn(async () => ({ types: over.served ?? PACKAGE_EXPORT_TYPES, entries: [] })),
    };
    const kernel: any = {
        context: { getService: (name: string) => (name === 'objectql' ? { registry } : name === 'protocol' ? protocol : null) },
    };
    return new HttpDispatcher(kernel);
}

async function exportOf(dispatcher: HttpDispatcher, id = APP, who = admin()): Promise<any> {
    const { response } = await dispatcher.handlePackages(`/${encodeURIComponent(id)}/export`, 'GET', undefined, {}, who) as any;
    expect(response?.status, JSON.stringify(response?.body)).toBe(200);
    const parsed = PackageExportManifestSchema.safeParse(response.body.data);
    expect(parsed.success, JSON.stringify(parsed.error?.issues)).toBe(true);
    return response.body.data;
}

const template = (name: string, locale: string, subject: string, extra: object = {}) =>
    ({ name, label: 'Welcome', locale, subject, bodyHtml: '<p>hi</p>', _packageId: APP, ...extra });

describe('[#43792] every metadata type a package may hold is exported or named as left out', () => {
    it('asks about every registry type and every type only the manifest spells', () => {
        for (const { type } of DEFAULT_METADATA_TYPE_REGISTRY) expect(PACKAGE_EXPORT_TYPES).toContain(type);
        for (const type of Object.values(PLURAL_TO_SINGULAR)) expect(PACKAGE_EXPORT_TYPES).toContain(type);
    });

    it.each(PACKAGE_EXPORT_TYPES.filter((type) => packageExportRouteOf(type).route !== 'inside'))('%s', async (type) => {
        const item = {
            name: 'crm_one', label: 'One', extend: 'crm_one', locale: 'zh-CN', object: 'crm_one', records: [], options: [], _packageId: APP,
        };
        const manifest = await exportOf(make({ [APP]: { [type]: [item] } }));
        const decided = packageExportRouteOf(type);
        if (decided.route === 'key') {
            expect(manifest[decided.key], type).toHaveLength(1);
            expect(manifest.leftOut).toBeUndefined();
        } else if (decided.route === 'left_out') {
            expect(manifest.leftOut).toEqual([{ type, count: 1, names: ['crm_one'], reason: decided.reason }]);
            const { leftOut: _named, ...carried } = manifest;
            expect(Object.values(carried).some(Array.isArray), 'nothing of it is carried').toBe(false);
        }
    });

    it('a type carried inside another one is never an item: only `field`, inside its object', () => {
        const inside = PACKAGE_EXPORT_TYPES.filter((type) => packageExportRouteOf(type).route === 'inside');
        expect(inside).toEqual(['field']);
        expect(packageExportRouteOf('object')).toMatchObject({ route: 'key' });
    });

    it('a type no row knows is left out by name, never dropped', () => {
        for (const type of ['a_later_type', 'constructor', '__proto__']) {
            expect(packageExportRouteOf(type), type).toEqual({ route: 'left_out', reason: 'not_supported' });
        }
    });
});

describe('[#43792] seeds travel as `data`', () => {
    it('carries every dataset the record declares, two of one object included, then the authored seeds by name, with no key of the store', async () => {
        const declared = [
            { object: 'crm_stage', externalId: 'code', records: [{ code: 'a' }] },
            { object: 'crm_stage', externalId: 'code', records: [{ code: 'b' }] },
        ];
        const manifest = await exportOf(make({
            [APP]: {
                seed: [
                    { name: 'z_last', object: 'crm_stage', mode: 'insert', records: [{ code: 'z', name: 'Z' }], _packageId: APP, _lock: 'none', _provenance: 'package' },
                    { name: 'c_first', object: 'crm_stage', records: [{ code: 'c', name: 'C' }], _packageId: APP },
                ],
                // The registry files the declared datasets per object: one item, the last. Never read.
                data: [{ ...declared[1], _packageId: APP }],
            },
        }, { [APP]: { data: declared } }));
        expect(manifest.data).toEqual([
            ...declared,
            { object: 'crm_stage', records: [{ code: 'c', name: 'C' }] },
            { object: 'crm_stage', mode: 'insert', records: [{ code: 'z', name: 'Z' }] },
        ]);
        expect(manifest.leftOut).toBeUndefined();
    });
});

describe('[#43792] translations travel as `translations`', () => {
    it('carries the declared bundles, then one bundle per authored item by name, keyed by its language', async () => {
        const declared = [{ 'zh-CN': { objects: { crm_stage: { label: '阶段' } } }, 'de-DE': { objects: {} } }];
        const manifest = await exportOf(make({
            [APP]: {
                translation: [
                    { name: 'crm_b', label: 'B', locale: 'zh-CN', objects: { crm_stage: { label: '二' } }, _packageId: APP },
                    { name: 'crm_a', locale: 'fr-FR', apps: { crm: { label: 'Ventes' } }, _packageId: APP, _packageVersion: '1.0.0' },
                ],
            },
        }, { [APP]: { translations: declared } }));
        expect(manifest.translations).toEqual([
            ...declared,
            { 'fr-FR': { apps: { crm: { label: 'Ventes' } } } },
            { 'zh-CN': { objects: { crm_stage: { label: '二' } } } },
        ]);
    });

    it('names an item that does not say its language, and carries the rest', async () => {
        const manifest = await exportOf(make({
            [APP]: { translation: [{ name: 'crm_lost', objects: {}, _packageId: APP }, { name: 'crm_zh', locale: 'zh-CN', objects: {}, _packageId: APP }] },
        }));
        expect(manifest.translations).toEqual([{ 'zh-CN': { objects: {} } }]);
        expect(manifest.leftOut).toEqual([{ type: 'translation', count: 1, names: ['crm_lost'], reason: 'no_language' }]);
    });

    // [#43949] Its install writes each language back as one item of the
    // target's pair, so the export carries them as any package's: one bundle
    // per item, in the order the server merges them, two of one language too.
    it('a customization package carries its translations, one bundle per item, two of one language included', async () => {
        const manifest = await exportOf(make({
            [APP]: {},
            [PAIR]: {
                translation: [
                    { name: 'crm_stage_dashboard_zh_cn', locale: 'zh-CN', dashboards: { crm_stage: { label: '阶段' } }, _packageId: PAIR },
                    { name: 'crm_custom_zh', locale: 'zh-CN', objects: { crm_stage: { label: '改' } }, _packageId: PAIR },
                ],
                seed: [{ name: 'crm_more', object: 'crm_stage', records: [{ code: 'p' }], _packageId: PAIR }],
            },
        }), PAIR);
        expect(manifest.translations).toEqual([
            { 'zh-CN': { objects: { crm_stage: { label: '改' } } } },
            { 'zh-CN': { dashboards: { crm_stage: { label: '阶段' } } } },
        ]);
        expect(manifest.data).toEqual([{ object: 'crm_stage', records: [{ code: 'p' }] }]);
        expect(manifest).not.toHaveProperty('leftOut');
    });
});

describe('[#43792] every language of an email template travels', () => {
    it('carries both languages of one template', async () => {
        const manifest = await exportOf(make({
            [APP]: { email_template: [template('crm.welcome', 'en-US', 'Welcome'), template('crm.welcome', 'zh-CN', '欢迎')] },
        }));
        expect(manifest.emailTemplates.map((t: any) => [t.name, t.locale, t.subject])).toEqual([
            ['crm.welcome', 'en-US', 'Welcome'], ['crm.welcome', 'zh-CN', '欢迎'],
        ]);
    });

    it('an override of one language stays out of the base\'s export, which keeps its own text in that language', async () => {
        const shippedZh = template('crm.welcome', 'zh-CN', '欢迎');
        const getArtifactItem = vi.fn((_type: string, _name: string, _pkg: string, member?: string) => (member === 'zh-CN' ? shippedZh : undefined));
        const manifest = await exportOf(make({
            [APP]: {
                email_template: [
                    template('crm.welcome', 'en-US', 'Welcome'),
                    template('crm.welcome', 'zh-CN', '你好', { overrides: { package: APP, basedOn: '1.0.0' }, _packageId: PAIR }),
                ],
            },
        }, {}, { registry: { getArtifactItem } }));
        expect(manifest.emailTemplates.map((t: any) => [t.locale, t.subject])).toEqual([['en-US', 'Welcome'], ['zh-CN', '欢迎']]);
    });
});

describe('[#43792] `leftOut` says what and why, and nothing else', () => {
    const datasources: Items = {
        datasource: [
            { name: 'crm_dw', label: 'DW', driver: 'postgres', config: { host: 'db.internal', username: 'app', database: 'dw' }, _packageId: APP },
            { name: 'crm_cold', label: 'Cold', driver: 'postgres', config: { host: 'cold.internal' }, _packageId: APP },
        ],
    };

    it('names the datasources and carries no byte of their settings', async () => {
        const manifest = await exportOf(make({ [APP]: datasources }));
        expect(manifest.leftOut).toEqual([{ type: 'datasource', count: 2, names: ['crm_cold', 'crm_dw'], reason: 'connection_details' }]);
        expect(JSON.stringify(manifest)).not.toMatch(/internal|postgres|"dw"/i);
    });

    it('gives the names only to a caller who may read items of the type; the count and reason to every reader', async () => {
        const items = { [APP]: datasources };
        for (const caps of [['setup.access'], ['studio.access']]) {
            const manifest = await exportOf(make(items), APP, holding(caps));
            expect(manifest.leftOut, caps.join()).toEqual([{ type: 'datasource', count: 2, reason: 'connection_details' }]);
        }
        const manifest = await exportOf(make(items), APP, admin());
        expect(manifest.leftOut[0].names).toEqual(['crm_cold', 'crm_dw']);
    });

    it('is absent when nothing was left out, and the bundle read answers the same entry', async () => {
        const whole = await exportOf(make({ [APP]: { object: [{ name: 'crm_stage', fields: {}, _packageId: APP }] } }));
        expect(whole).not.toHaveProperty('leftOut');
        const dispatcher = make({ [APP]: { ...datasources, seed: [{ name: 's', object: 'crm_stage', records: [], _packageId: APP }] } });
        const { response } = await dispatcher.handlePackages('/export', 'GET', undefined, {}, admin()) as any;
        expect(response.body.data.packages).toEqual([await exportOf(dispatcher)]);
        expect(response.body.data.packages[0].leftOut).toHaveLength(1);
    });
});

describe('[#43792] whole or absent', () => {
    it.each(['seed', 'translation', 'email_template', 'datasource', 'external_catalog'])('a failed read of `%s` refuses the export', async (type) => {
        const { response } = await make({ [APP]: {} }, {}, { failing: type })
            .handlePackages(`/${APP}/export`, 'GET', undefined, {}, admin()) as any;
        expect({ status: response.status, code: response.body.error?.code }).toEqual({ status: 500, code: 'INTERNAL_ERROR' });
        expect(response.body.error.message).toContain(`'${type}'`);
    });

    it('CONTROL: a type this runtime does not serve is skipped', async () => {
        const manifest = await exportOf(make({ [APP]: {} }, {}, { failing: 'external_catalog', served: ['object'] }));
        expect(manifest).not.toHaveProperty('leftOut');
    });
});

describe('[#43792] a package\'s picklist extensions are read from its record too', () => {
    it('carries a declared one, and the stored item in its place for the same list', async () => {
        const declared = [{ extend: 'crm_status', options: [{ value: 'old' }] }, { extend: 'crm_rating', options: [{ value: 'hot' }] }];
        const manifest = await exportOf(make({
            [APP]: { picklist_extension: [{ name: 'crm_status', extend: 'crm_status', options: [{ value: 'new' }], _packageId: APP }] },
        }, { [APP]: { picklistExtensions: declared } }));
        expect(manifest.picklistExtensions.map((p: any) => [p.extend, p.options[0].value])).toEqual([['crm_status', 'new'], ['crm_rating', 'hot']]);
    });
});
