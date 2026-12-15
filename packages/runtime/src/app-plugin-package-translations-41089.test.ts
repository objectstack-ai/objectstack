// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#41089] An app loaded at boot hands its translations to the i18n slot
 * under its own id, so a later reinstall replaces them.
 *
 * The install door (`MarketplaceInstallLocalPlugin`, cloud-connection) loads a
 * package's bundles through the slot's `replacePackageTranslations(id, …)`,
 * which takes the rows earlier loaded under that id out first. Rows the boot
 * loaded with a bare `loadTranslations` belong to no id, so an app booted with
 * the server and then reinstalled over it with a version that drops a key
 * kept serving that key until a restart. `AppPlugin` now uses the same seam,
 * under the app's id, on both built-in engines; a slot without it is loaded
 * as before.
 */

// The source under test reaches `@objectstack/metadata` through a lazy `import()`;
// its first load is paid here, at collection, never inside a clocked case.
import '@objectstack/metadata';
import { describe, it, expect, vi } from 'vitest';
import { createMemoryI18n } from '@objectstack/core';
import type { PluginContext } from '@objectstack/core';
import { FileI18nAdapter } from '@objectstack/service-i18n';
import { AppPlugin } from './app-plugin.js';

const APP = 'com.example.crm';
const HELP = 'objects.crm_account.fields.name.help';
const V1 = { 'zh-CN': { objects: { crm_account: { fields: { name: { label: '客户名称', help: '公司或组织的法定名称' } } } } } };
const V2 = { 'zh-CN': { objects: { crm_account: { fields: { name: { label: '客户全称' } } } } } };

function makeContext(i18n: unknown): PluginContext {
    return {
        logger: { info: vi.fn(), error: vi.fn(), warn: vi.fn(), debug: vi.fn() },
        registerService: vi.fn(),
        getService: vi.fn((name: string) => {
            if (name === 'i18n') return i18n;
            if (name === 'objectql') return { registry: {} };
            return undefined;
        }),
        getServices: vi.fn(),
        hook: vi.fn(),
        trigger: vi.fn(),
    } as unknown as PluginContext;
}

const ENGINES: Array<[string, () => any]> = [
    ['the core in-memory fallback', () => createMemoryI18n()],
    ['FileI18nAdapter', () => new FileI18nAdapter({ defaultLocale: 'en' })],
];

describe.each(ENGINES)('[#41089] AppPlugin boot load, then a reinstall under the same id — %s', (_name, make) => {
    it('the key the reinstalled version dropped is no longer served', async () => {
        const i18n = make();
        await new AppPlugin({ id: APP, translations: [V1] }).start!(makeContext(i18n));
        expect(i18n.t(HELP, 'zh-CN')).toBe('公司或组织的法定名称');

        // What the install door does on a reinstall or an upgrade of APP.
        i18n.replacePackageTranslations(APP, V2);

        expect(i18n.t(HELP, 'zh-CN')).toBe(HELP);
        expect(i18n.t('objects.crm_account.fields.name.label', 'zh-CN')).toBe('客户全称');
    });

    it('an uninstall (nothing to put back) withdraws the boot-loaded rows; a platform bundle stays', async () => {
        const i18n = make();
        await new AppPlugin({ id: APP, translations: [V1] }).start!(makeContext(i18n));
        i18n.loadTranslations('zh-CN', { objects: { sys_user: { label: '用户' } } });

        i18n.replacePackageTranslations(APP, {});

        expect(i18n.t('objects.crm_account.fields.name.label', 'zh-CN')).toBe('objects.crm_account.fields.name.label');
        expect(i18n.t('objects.sys_user.label', 'zh-CN')).toBe('用户');
    });
});

describe('[#41089] a slot without the seam is loaded as before', () => {
    it('every locale entry goes through loadTranslations', async () => {
        const loadTranslations = vi.fn();
        await new AppPlugin({ id: APP, translations: [V1, { 'en': { objects: {} } }] }).start!(makeContext({ loadTranslations }));
        expect(loadTranslations.mock.calls.map((c) => c[0])).toEqual(['zh-CN', 'en']);
    });
});
