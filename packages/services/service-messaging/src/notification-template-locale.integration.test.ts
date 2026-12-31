// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#47387] A notification template written with no language is stored in the
 * organization's, not in English.
 *
 * On a real `ObjectQL` over `SqlDriver` (better-sqlite3) with the real object,
 * so the `required` rule and the column are the ones a write meets: the object
 * declares no default, and only the hook stands between an omitted language and
 * a refusal.
 */

import { afterEach, describe, expect, it } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { createMemoryI18n } from '@objectstack/core';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import { SqlDriver } from '@objectstack/driver-sql';
import { NotificationTemplate } from './objects/index.js';
import { TEMPLATE_OBJECT } from './template-renderer.js';
import { bindTemplateLocale, readTemplateLocale, unbindTemplateLocale } from './notification-template-locale.js';

const SYS_ORGANIZATION = { name: 'sys_organization', label: 'Organization', managedBy: 'better-auth', fields: { name: { type: 'text', label: 'Name' } } };
const as = (organization: string) => ({ context: { isSystem: true, tenantId: organization } as ExecutionContext });

let engine: ObjectQL | undefined;
afterEach(async () => {
    try { await engine?.destroy(); } catch { /* noop */ }
    engine = undefined;
});

/** `set` is what each organization chose in Setup; `'throws'` is a settings store that cannot be read. */
async function boot(opts: { set?: Record<string, string> | 'throws'; appDefault?: string; bind?: boolean } = {}) {
    const ql = new ObjectQL();
    ql.registerDriver(new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true }), true);
    await ql.init();
    for (const def of [SYS_ORGANIZATION, NotificationTemplate]) ql.registry.registerObject(def as any, '@objectstack/service-messaging');
    await ql.syncSchemas();
    ql.setTenancyPostureProvider(() => 'isolated');
    for (const id of ['org_zh', 'org_de', 'org_none']) await ql.insert('sys_organization', { id, name: id }, as(id));
    engine = ql;

    const i18n = createMemoryI18n();
    if (opts.appDefault) i18n.setDefaultLocale(opts.appDefault);
    const settings = {
        async get(_namespace: string, _key: string, ctx?: { tenantId?: string }) {
            if (opts.set === 'throws') throw new Error('settings store down');
            const value = opts.set?.[ctx?.tenantId ?? ''];
            return value ? { value, source: 'tenant' } : { value: 'en-US', source: 'default' };
        },
    };
    const services: Record<string, unknown> = { settings, ...(opts.appDefault ? { i18n } : {}) };
    if (opts.bind !== false) {
        expect(bindTemplateLocale(ql as any, (organization) => readTemplateLocale((name) => services[name], organization))).toBe(true);
    }
    return ql;
}

let topic = 0;
const template = (over: Record<string, unknown> = {}) => ({
    topic: `deal.won_${topic++}`, channel: 'email', subject: 'S', body: 'B', format: 'text', is_active: true, ...over,
});
async function write(ql: ObjectQL, organization: string, over?: Record<string, unknown>): Promise<unknown> {
    const row = template(over);
    await ql.insert(TEMPLATE_OBJECT, row, as(organization));
    const [stored] = await ql.find(TEMPLATE_OBJECT, { where: { topic: row.topic } }, as(organization));
    return stored?.locale;
}

describe('a template written with no language takes the organization language (#47387)', () => {
    it("each organization's own setting decides, whether the key is absent or null", async () => {
        const ql = await boot({ set: { org_zh: 'zh-CN', org_de: 'de' }, appDefault: 'fr' });
        expect(await write(ql, 'org_zh')).toBe('zh-CN');
        expect(await write(ql, 'org_zh', { locale: null })).toBe('zh-CN');
        expect(await write(ql, 'org_de')).toBe('de');
    });

    it("with nothing set, the app's declared default, then English", async () => {
        expect(await write(await boot({ appDefault: 'fr' }), 'org_none')).toBe('fr');
        await engine?.destroy();
        expect(await write(await boot(), 'org_none')).toBe('en');
    });

    it('a language the write names is kept', async () => {
        const ql = await boot({ set: { org_zh: 'zh-CN' } });
        expect(await write(ql, 'org_zh', { locale: 'en' })).toBe('en');
    });

    it('a stored template keeps its language when it is edited', async () => {
        const ql = await boot({ set: { org_zh: 'zh-CN' } });
        const row = template({ locale: 'en' });
        const { id } = await ql.insert(TEMPLATE_OBJECT, row, as('org_zh')) as { id: string };
        await ql.update(TEMPLATE_OBJECT, { id, subject: 'Changed' }, as('org_zh'));
        const [stored] = await ql.find(TEMPLATE_OBJECT, { where: { id } }, as('org_zh'));
        expect(stored).toMatchObject({ subject: 'Changed', locale: 'en' });
    });

    it('a setting that cannot be read fails the write instead of storing a guess', async () => {
        const ql = await boot({ set: 'throws', appDefault: 'fr' });
        await expect(write(ql, 'org_zh')).rejects.toThrow(/settings store down/);
        // Naming the language asks nothing.
        expect(await write(ql, 'org_zh', { locale: 'zh-CN' })).toBe('zh-CN');
    });

    it('CONTROL: without the hook the omitted language is refused, so nothing else supplies it', async () => {
        await expect(write(await boot({ bind: false }), 'org_zh')).rejects.toThrow();
        await engine?.destroy();
        const ql = await boot({ set: { org_zh: 'zh-CN' } });
        unbindTemplateLocale(ql as any);
        await expect(write(ql, 'org_zh')).rejects.toThrow();
    });
});
