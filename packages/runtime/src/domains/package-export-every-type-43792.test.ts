// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#43792] An export carries everything that belongs to the package, or names
 * what it does not carry with the reason.
 *
 * The list of metadata types is the platform's own (`MetadataTypeSchema` and
 * the stack's collections), read here and never copied: a type added later is
 * neither exported nor given a reason, and turns the first suite red instead
 * of being lost from every export.
 *
 * The door is the real dispatcher over a registry and a protocol double, as in
 * `packages-export-bundle.test.ts`. The round trip between two real servers is
 * `packages/qa/dogfood/test/package-export-roundtrip-43792.dogfood.test.ts`.
 */
import { describe, expect, it } from 'vitest';
import { PackageExportManifestSchema } from '@objectstack/spec/api';
import { SeedSchema } from '@objectstack/spec/data';
import { MetadataTypeSchema } from '@objectstack/spec/kernel';
import { PLURAL_TO_SINGULAR } from '@objectstack/spec/shared';
import { TranslationBundleSchema } from '@objectstack/spec/system';
import { HttpDispatcher } from '../http-dispatcher.js';
import {
    PACKAGE_EXPORT_COLLECTIONS,
    PACKAGE_EXPORT_LEFT_OUT_REASONS,
    packageExportLeftOutTypes,
} from './package-export-contents.js';

const PKG = 'com.example.crm';
const PAIR = 'com.example.crm.custom';
const SYSTEM: any = { request: {}, environmentId: 'platform', executionContext: { isSystem: true } };

/** Every type a package may hold, by the platform's own two lists. */
const PLATFORM_TYPES = [...new Set<string>([...MetadataTypeSchema.options, ...Object.values(PLURAL_TO_SINGULAR)])].sort();

interface World {
    id?: string;
    /** The package's stored items, by type. */
    items?: Record<string, any[]>;
    /** Its registry row's manifest, beyond the identity keys. */
    manifest?: Record<string, unknown>;
    /** The registry's code artifacts, for a layer that lists an override in place of the package's own item. */
    artifacts?: (type: string, name: string, packageId: string, member?: string) => unknown;
    noRow?: boolean;
}

async function exported({ id = PKG, items = {}, manifest = {}, artifacts, noRow }: World): Promise<any> {
    const row = { id, source: 'authored', enabled: true, manifest: { id, name: 'crm', version: '1.0.0', namespace: 'crm', ...manifest } };
    const registry = {
        getAllPackages: () => (noRow ? [] : [row]),
        getPackage: (asked: string) => (!noRow && asked === id ? row : undefined),
        ...(artifacts ? { getArtifactItem: artifacts } : {}),
    };
    const protocol = {
        getMetaItemsPerPackage: async ({ type, packageId }: { type: string; packageId: string }) => ({ items: packageId === id ? items[type] ?? [] : [] }),
        getMetaItems: async () => ({ items: [] }),
        getMetaItemForExecution: async ({ type, name }: { type: string; name: string }) => ({ item: items[type]?.find((i) => i.name === name) }),
    };
    const kernel: any = {
        context: { getService: (name: string) => (name === 'objectql' ? { registry } : name === 'protocol' ? protocol : null) },
    };
    const res: any = await new HttpDispatcher(kernel).handlePackages(`/${id}/export`, 'GET', undefined, {}, SYSTEM);
    if (res.response?.status !== 200) return { status: res.response?.status };
    const answer = JSON.parse(JSON.stringify(res.response.body.data));
    const parsed = PackageExportManifestSchema.safeParse(answer);
    expect(parsed.success, JSON.stringify(parsed.error?.issues)).toBe(true);
    return answer;
}

/** One item of `type` as the per-package layer lists it: enough of a body to be carried or named. */
function itemOf(type: string): Record<string, unknown> {
    const name = `crm_${type}_one`;
    const envelope = { _packageId: PKG, _provenance: 'user', _id: 'row_1' };
    if (type.endsWith('_extension')) return { name, extend: `other_${type}`, ...envelope };
    if (type === 'translation') return { name, locale: 'fr', messages: { hello: 'Bonjour' }, ...envelope };
    if (type === 'seed') return { name, object: 'crm_lead', externalId: 'title', records: [{ title: 'One' }], ...envelope };
    return { name, label: 'One', ...envelope };
}

describe('[#43792] every metadata type a package may hold is exported or named as left out', () => {
    it('each platform type is in exactly one of the two tables: a new type must be given a key or a reason', () => {
        const carried = PACKAGE_EXPORT_COLLECTIONS.map(({ type }) => type);
        const reasoned = Object.keys(PACKAGE_EXPORT_LEFT_OUT_REASONS);
        expect(PLATFORM_TYPES.length).toBeGreaterThan(30);
        expect([...carried, ...reasoned].sort()).toEqual(PLATFORM_TYPES);
        // And no two collections share a key, so none overwrites another.
        const keys = PACKAGE_EXPORT_COLLECTIONS.map(({ key }) => key);
        expect(new Set(keys).size).toBe(keys.length);
    });

    it('leaves out these types and no others', () => {
        expect(packageExportLeftOutTypes().sort()).toEqual(['datasource', 'external_catalog', 'field']);
    });

    it.each(PLATFORM_TYPES)('an item of type %s is in the export under its key, or named with the reason', async (type) => {
        const answer = await exported({ items: { [type]: [itemOf(type)] } });
        const collection = PACKAGE_EXPORT_COLLECTIONS.find((c) => c.type === type);
        if (!collection) {
            expect(answer.leftOut).toEqual([{ type, names: [`crm_${type}_one`], reason: PACKAGE_EXPORT_LEFT_OUT_REASONS[type] }]);
            return;
        }
        expect(answer.leftOut).toBeUndefined();
        // `views` hands an expanded view to its sibling channel.
        const written = [...(answer[collection.key] ?? []), ...(type === 'view' ? answer.viewItems ?? [] : [])];
        expect(written).toHaveLength(1);
        expect(Object.keys(written[0]).filter((k) => k.startsWith('_'))).toEqual([]);
    });
});

describe('[#43792] translations, seeds and email templates travel in the shape an install reads', () => {
    it('writes stored translations as one bundle, each language once, merged in name order', async () => {
        const { translations, leftOut } = await exported({
            items: {
                translation: [
                    { name: 'crm_zh_two', label: 'Fields', locale: 'zh-CN', objects: { crm_lead: { fields: { title: { label: '标题' } } } }, _packageId: PKG },
                    { name: 'crm_fr', locale: 'fr', messages: { hello: 'Bonjour' }, _packageId: PKG },
                    { name: 'crm_zh_one', locale: 'zh-CN', objects: { crm_lead: { label: '线索' } }, _packageId: PKG },
                ],
            },
        });
        expect(translations).toEqual([{
            fr: { messages: { hello: 'Bonjour' } },
            'zh-CN': { objects: { crm_lead: { label: '线索', fields: { title: { label: '标题' } } } } },
        }]);
        expect(TranslationBundleSchema.safeParse(translations[0]).success).toBe(true);
        expect(leftOut).toBeUndefined();
    });

    it('reads the language of an old item from its name, and names an item that has none', async () => {
        const { translations, leftOut } = await exported({
            items: { translation: [{ name: 'zh_CN', messages: { a: 'A' } }, { name: 'crm_old_strings', messages: { b: 'B' } }] },
        });
        expect(translations).toEqual([{ zh_CN: { messages: { a: 'A' } } }]);
        expect(leftOut).toEqual([{ type: 'translation', names: ['crm_old_strings'], reason: expect.stringContaining('which language') }]);
    });

    it('writes a stored seed as the dataset an install loads: `data`, without the item name', async () => {
        const { data } = await exported({ items: { seed: [itemOf('seed')] } });
        expect(data).toEqual([{ object: 'crm_lead', externalId: 'title', records: [{ title: 'One' }] }]);
        expect(SeedSchema.safeParse(data[0]).success).toBe(true);
    });

    it('writes both languages of one email template', async () => {
        const template = (locale: string, subject: string) => ({ name: 'crm_welcome', label: 'Welcome', locale, subject, bodyHtml: '<p>Hi</p>', _packageId: PKG });
        const { emailTemplates } = await exported({ items: { email_template: [template('en-US', 'Hello'), template('zh-CN', '你好')] } });
        expect(emailTemplates.map((t: any) => [t.name, t.locale, t.subject])).toEqual([['crm_welcome', 'en-US', 'Hello'], ['crm_welcome', 'zh-CN', '你好']]);
    });

    it('puts back the package\'s own template of the language another package overrides, and keeps the other language', async () => {
        const own = (locale: string, subject: string) => ({ name: 'crm_welcome', locale, subject, _packageId: PKG });
        const asked: unknown[][] = [];
        const { emailTemplates } = await exported({
            items: { email_template: [own('en-US', 'Hello'), { ...own('zh-CN', 'Edited'), overrides: { package: PKG, basedOn: '1.0.0' } }] },
            artifacts: (...args) => { asked.push(args); return args[3] === 'zh-CN' ? own('zh-CN', '你好') : own('en-US', 'Hello'); },
        });
        expect(emailTemplates).toEqual([
            { name: 'crm_welcome', locale: 'en-US', subject: 'Hello' },
            { name: 'crm_welcome', locale: 'zh-CN', subject: '你好' },
        ]);
        expect(asked).toEqual([['email_template', 'crm_welcome', PKG, 'zh-CN']]);
    });
});

describe('[#43792] an installed package exports what it was installed with, so a second export is the first', () => {
    const FILE = {
        translations: [{ 'zh-CN': { objects: { crm_lead: { label: '线索' } } } }],
        data: [{ object: 'crm_lead', externalId: 'title', records: [{ title: 'One' }] }],
        picklistExtensions: [{ extend: 'base_stage', options: [{ value: 'won', label: 'Won' }] }],
        navigationContributions: [{ app: 'base_app', items: [{ id: 'nav_crm', type: 'object', objectName: 'crm_lead' }] }],
    };

    it('reads them back from the registry row, where an install files no item', async () => {
        const answer = await exported({ manifest: FILE });
        expect(answer).toMatchObject(FILE);
        expect(answer.leftOut).toBeUndefined();
    });

    it('adds what was written in the console afterwards, and an item of the same list is the one exported', async () => {
        const answer = await exported({
            manifest: FILE,
            items: {
                translation: [{ name: 'crm_zh', locale: 'zh-CN', objects: { crm_lead: { label: '客户线索' } } }],
                seed: [{ name: 'crm_more', object: 'crm_deal', records: [{ title: 'Two' }] }],
                picklist_extension: [{ name: 'base_stage', extend: 'base_stage', options: [{ value: 'lost', label: 'Lost' }] }],
            },
        });
        expect(answer.translations).toEqual([{ 'zh-CN': { objects: { crm_lead: { label: '客户线索' } } } }]);
        expect(answer.data.map((d: any) => d.object)).toEqual(['crm_lead', 'crm_deal']);
        expect(answer.picklistExtensions).toEqual([{ name: 'base_stage', extend: 'base_stage', options: [{ value: 'lost', label: 'Lost' }] }]);
    });
});

describe('[#43792] what is left out is named, by name only, and only when there is something', () => {
    it('names the datasources a package stores and declares, and writes no connection detail', async () => {
        const secretFree = (name: string) => ({ name, driver: 'postgres', config: { host: 'db.internal.example', username: 'crm_reader' } });
        for (const declared of [[secretFree('crm_dwh')], { crm_dwh: secretFree('crm_dwh') }]) {
            const answer = await exported({ manifest: { datasources: declared }, items: { datasource: [secretFree('crm_erp')] } });
            expect(answer.leftOut).toEqual([{ type: 'datasource', names: ['crm_dwh', 'crm_erp'], reason: PACKAGE_EXPORT_LEFT_OUT_REASONS.datasource }]);
            expect(answer.datasources).toBeUndefined();
            expect(JSON.stringify(answer)).not.toMatch(/db\.internal|crm_reader|postgres/);
        }
    });

    it('names the code of a package that has any', async () => {
        const { leftOut } = await exported({ manifest: { functions: { crm_sweep: { effect: 'writes' } }, runtimeModule: 'dist/runtime.mjs' } });
        expect(leftOut).toEqual([{ type: 'code', names: ['crm_sweep'], reason: expect.stringContaining('code') }]);
        expect((await exported({ manifest: { runtimeModule: 'dist/runtime.mjs' } })).leftOut[0].names).toEqual(['dist/runtime.mjs']);
    });

    it('names the seeds of a customization package, whose install loads no records, and still writes its translations', async () => {
        const answer = await exported({
            id: PAIR,
            items: { seed: [{ name: 'crm_extra', object: 'crm_lead', records: [{ title: 'Three' }] }], translation: [{ name: 'fr', locale: 'fr', messages: { a: 'A' } }] },
        });
        expect(answer.data).toBeUndefined();
        expect(answer.leftOut).toEqual([{ type: 'seed', names: ['crm_extra'], reason: expect.stringContaining('does not load sample data') }]);
        expect(answer.translations).toEqual([{ fr: { messages: { a: 'A' } } }]);
    });

    it('omits the key when everything the package holds is in the export', async () => {
        expect(Object.keys(await exported({ items: { object: [{ name: 'crm_lead', fields: {}, _packageId: PKG }] } }))).not.toContain('leftOut');
    });

    it('answers a package known only by a datasource, and still 404s an unknown one', async () => {
        expect((await exported({ noRow: true, items: { datasource: [{ name: 'crm_erp' }] } })).leftOut).toHaveLength(1);
        expect(await exported({ noRow: true })).toEqual({ status: 404 });
    });
});
