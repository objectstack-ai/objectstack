// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A `zh-CN` reader gets an installed package's `zh-Hans` strings (#39867).
 *
 * Ruling F of #29349: `zh-Hans` is the write tag, `zh-CN` a read alias. The
 * platform plugins still push their bundles as `zh-CN`; a package written to
 * the rule ships `zh-Hans`. The i18n providers held each code as its own
 * bundle, so `GET /i18n/translations/zh-CN` — the request a 简体中文 console
 * makes — answered the platform's strings and none of the package's, and the
 * Starter rendered in English in a Chinese workspace.
 *
 * The composition is the real one end to end: an unmanaged, re-namespaced
 * install through the real protocol stores the package's bundle as a
 * `translation` row; the real authored-translation sync of
 * `I18nServicePlugin` loads it into the real `FileI18nAdapter`; the real
 * dispatcher domain serves the route. The body is what is asserted.
 */

import { randomUUID } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
// Paid at collection, not inside a clocked case: the dispatcher reaches it lazily (check:test-source-alias).
import '@objectstack/metadata';
import { ObjectKernel } from '@objectstack/core';
import type { II18nService } from '@objectstack/spec/contracts';
import { ObjectQL, ObjectQLPlugin } from '@objectstack/objectql';
import { I18nServicePlugin } from '@objectstack/service-i18n';
import { HttpDispatcher } from '../http-dispatcher.js';

type Stores = Map<string, Map<string, Record<string, unknown>>>;

/** In-memory driver, equality-only WHERE (the shape the objectql import battery uses). */
function makeMemoryDriver(stores: Stores) {
    const storeFor = (obj: string) => {
        let s = stores.get(obj);
        if (!s) { s = new Map(); stores.set(obj, s); }
        return s;
    };
    const matchesWhere = (row: Record<string, unknown>, where: any): boolean => {
        if (!where || typeof where !== 'object') return true;
        for (const [k, v] of Object.entries(where)) {
            if (k === '$and' && Array.isArray(v)) {
                if (!v.every((w: any) => matchesWhere(row, w))) return false;
                continue;
            }
            if (k === '$or' && Array.isArray(v)) {
                if (!v.some((w: any) => matchesWhere(row, w))) return false;
                continue;
            }
            if (k.startsWith('$')) continue;
            const expected = (v && typeof v === 'object' && '$eq' in (v as any)) ? (v as any).$eq : v;
            if ((row[k] ?? null) !== (expected ?? null)) return false;
        }
        return true;
    };
    const driver: any = {
        name: 'memory', version: '0.0.0', supports: {} as any,
        async connect() {}, async disconnect() {}, async checkHealth() { return true; },
        async execute() { return null; },
        async find(object: string, ast: any) {
            const rows = Array.from(storeFor(object).values()).filter((r) => matchesWhere(r, ast?.where));
            return typeof ast?.limit === 'number' ? rows.slice(0, ast.limit) : rows;
        },
        async findOne(object: string, ast: any) {
            for (const r of storeFor(object).values()) if (matchesWhere(r, ast?.where)) return r;
            return null;
        },
        async create(object: string, data: Record<string, unknown>) {
            const id = (data.id as string) ?? `r_${randomUUID()}`;
            const row = { ...data, id };
            storeFor(object).set(id, row);
            return row;
        },
        async update(object: string, id: string, data: Record<string, unknown>) {
            const s = storeFor(object);
            const cur = s.get(id);
            if (!cur) throw new Error(`not found: ${object}/${id}`);
            const updated = { ...cur, ...data, id };
            s.set(id, updated);
            return updated;
        },
        async upsert(object: string, data: Record<string, unknown>) {
            const id = data.id as string | undefined;
            if (id && storeFor(object).has(id)) return this.update(object, id, data);
            return this.create(object, data);
        },
        async delete(object: string, id: string) { return storeFor(object).delete(id); },
        async count(object: string, ast: any) { return (await this.find(object, ast)).length; },
        async bulkCreate(object: string, rows: Record<string, unknown>[]) {
            return Promise.all(rows.map((r) => this.create(object, r)));
        },
        async bulkUpdate() { return []; }, async bulkDelete() {},
        async beginTransaction() { return { commit: async () => {}, rollback: async () => {} }; },
        async commit() {}, async rollback() {},
    };
    return driver;
}

/** What a platform plugin pushes at `kernel:ready`: its own strings, under the legacy `zh-CN`. */
const PLATFORM_BUNDLE: Record<string, Record<string, unknown>> = {
    en: { objects: { sys_user: { label: 'User' } } },
    'zh-CN': { objects: { sys_user: { label: '用户' } } },
};

/** A Starter-shaped package that writes its Chinese under the table tag, as the rule asks. */
const STARTER = {
    id: 'com.example.starter',
    namespace: 'starter',
    version: '1.0.0',
    type: 'app',
    name: 'Starter',
    objects: [{
        name: 'starter_company',
        label: 'Company',
        sharingModel: 'private',
        fields: { name: { type: 'text', label: 'Company Name' } },
    }],
    translations: [{
        en: { objects: { starter_company: { label: 'Company', fields: { name: { label: 'Company Name' } } } } },
        'zh-Hans': { objects: { starter_company: { label: '公司', fields: { name: { label: '公司名称' } } } } },
    }],
};

const SIGNED_IN = { request: {}, executionContext: { userId: 'u_test', isSystem: false } } as never;

const kernels: ObjectKernel[] = [];
afterEach(async () => {
    for (const kernel of kernels.splice(0)) {
        if (kernel.getState() === 'running') await kernel.shutdown();
    }
});

/** Boot, push the platform bundle, install the Starter unmanaged under a new namespace. */
async function bootWithStarterCopy() {
    const kernel = new ObjectKernel({ logger: { level: 'silent' }, gracefulShutdown: false });
    kernels.push(kernel);
    const stores: Stores = new Map();
    const engine = new ObjectQL();
    engine.registerDriver(makeMemoryDriver(stores), true);
    await kernel.use(new ObjectQLPlugin({ ql: engine }));
    await kernel.use(new I18nServicePlugin({ defaultLocale: 'en', fallbackLocale: 'en' }));
    await kernel.bootstrap();

    const i18n = kernel.getService<II18nService>('i18n');
    for (const [locale, data] of Object.entries(PLATFORM_BUNDLE)) i18n.loadTranslations(locale, data);

    const protocol = kernel.getService('protocol') as any;
    await protocol.importUnmanagedPackage({
        manifest: STARTER,
        targetPackageId: 'com.example.starter-copy',
        targetNamespace: 'worksbiz',
    });

    // The stored row is the copy's: renamed keys, the package's own tag.
    const rows = Array.from(stores.get('sys_metadata')?.values() ?? []);
    const row = rows.find((r) => r.type === 'translation' && r.name === 'worksbiz_zh_hans');
    expect(row, `stored translation rows: ${rows.filter((r) => r.type === 'translation').map((r) => r.name)}`).toBeDefined();
    const body = typeof row!.metadata === 'string' ? JSON.parse(row!.metadata as string) : row!.metadata;
    expect(body).toMatchObject({ locale: 'zh-Hans', objects: { worksbiz_company: { label: '公司' } } });

    // The publish re-syncs the authored layer off the protocol's mutation event.
    await vi.waitFor(() => {
        expect((i18n.getTranslations('zh-Hans') as { objects?: Record<string, unknown> }).objects?.worksbiz_company)
            .toBeDefined();
    });

    return { kernel, i18n, dispatcher: new HttpDispatcher(kernel as never) };
}

async function translations(dispatcher: HttpDispatcher, locale: string) {
    const result = await dispatcher.handleI18n(`/translations/${locale}`, 'GET', {}, SIGNED_IN);
    expect(result.response?.status).toBe(200);
    return result.response?.body?.data?.translations as Record<string, any>;
}

describe('a legacy locale tag reads the canonical bundle, an installed package copy included (#39867)', () => {
    it('GET /i18n/translations/zh-CN carries the copy\'s zh-Hans strings beside the platform\'s zh-CN strings', async () => {
        const { dispatcher } = await bootWithStarterCopy();
        const served = await translations(dispatcher, 'zh-CN');

        expect(served.objects?.worksbiz_company?.label).toBe('公司');
        expect(served.objects?.worksbiz_company?.fields?.name?.label).toBe('公司名称');
        expect(served.objects?.sys_user?.label).toBe('用户');
    });

    it('every spelling of the language reads the same bundle', async () => {
        const { dispatcher } = await bootWithStarterCopy();
        const canonical = await translations(dispatcher, 'zh-Hans');

        expect(canonical.objects?.sys_user?.label).toBe('用户');
        for (const alias of ['zh-CN', 'zh', 'zh-cn', 'zh-Hans-CN']) {
            expect(await translations(dispatcher, alias), alias).toEqual(canonical);
        }
    });

    it('t() answers a zh-CN reader from the copy\'s zh-Hans row', async () => {
        const { i18n } = await bootWithStarterCopy();
        expect(i18n.t('objects.worksbiz_company.label', 'zh-CN')).toBe('公司');
    });

    it('GET /i18n/locales lists the language once, by its table tag', async () => {
        const { dispatcher } = await bootWithStarterCopy();
        const result = await dispatcher.handleI18n('/locales', 'GET', {}, SIGNED_IN);
        const codes = (result.response?.body?.data?.locales as Array<{ code: string }>).map((l) => l.code);

        expect(codes.sort()).toEqual(['en', 'zh-Hans']);
    });
});
