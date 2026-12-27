// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#39650] Core's Change Owner topic (`record.owner_changed`) as this
 * service's topic registry describes it (ruling 7409753977 on #39412): core
 * cannot reach this package, so `MessagingServicePlugin` registers core's
 * `CHANGE_OWNER_NOTIFICATION_TOPIC_DESCRIPTOR`, and this package's bundle
 * carries its texts in every shipped language (`translations/messages.ts`).
 *
 * Two facts, each against the real producer:
 *
 *  - every declared variable is a payload member core's `changeRecordOwner` /
 *    `changeRecordsOwner` really send, on a real engine, and each renders
 *    through the template grammar (`interpolate`) to the value sent, as
 *    `{{ name }}` and as `{{ payload.name }}`;
 *  - the name, description and variable descriptions render from the bundle
 *    in each of its languages, translated, never the English fallback.
 *
 * [#45075] And the notice itself, as core emits it, rendered by this service:
 * on a deployment that defaults to Chinese, over an object authored in English,
 * each reader reads the object's name in the language of the sentence.
 */

import { describe, it, expect, afterEach } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import { OWNER_FIELD_DEF } from '@objectstack/spec/data';
import { SqlDriver } from '@objectstack/driver-sql';
import {
    CHANGE_OWNER_NOTIFICATION_TOPIC,
    CHANGE_OWNER_NOTIFICATION_TOPIC_DESCRIPTOR,
    changeRecordOwner,
    changeRecordsOwner,
    createMemoryI18n,
} from '@objectstack/core';
import { MessagingService, type EmitInput } from './messaging-service.js';
import { NotificationTextRenderer, type NotificationTextKeys } from './notification-text.js';
import { interpolate } from './template-renderer.js';
import { MessagingTranslations } from './translations/index.js';

const SYSTEM = { context: { isSystem: true } as ExecutionContext };
const CALLER = { userId: 'u_manager', tenantId: 'org_1' };

const SYS_USER = {
    name: 'sys_user', label: 'User', managedBy: 'better-auth',
    fields: {
        name: { type: 'text', label: 'Name' },
        banned: { type: 'boolean', label: 'Banned' },
        ban_expires: { type: 'datetime', label: 'Ban expires' },
    },
};
const LEAD = {
    name: 'lead', label: 'Lead', sharingModel: 'private',
    fields: { name: { type: 'text', label: 'Name' }, owner_id: OWNER_FIELD_DEF },
};

const silent: any = { debug() {}, info() {}, warn() {}, error() {} };
silent.child = () => silent;

let engine: ObjectQL | undefined;

afterEach(async () => {
    try { await engine?.destroy(); } catch { /* noop */ }
    engine = undefined;
});

/** A real engine with the caller, the new owner and three leads. */
async function boot(): Promise<ObjectQL> {
    const ql = new ObjectQL();
    ql.registerDriver(new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true }), true);
    await ql.init();
    ql.registry.registerObject(SYS_USER as any, '@objectstack/service-messaging');
    ql.registry.registerObject(LEAD as any, '@objectstack/service-messaging');
    await ql.syncSchemas();
    ql.setTenancyPostureProvider(() => 'single');
    for (const id of ['u_manager', 'u_next']) await ql.insert('sys_user', { id, name: id, banned: false }, SYSTEM);
    for (const id of ['l1', 'l2', 'l3']) await ql.insert('lead', { id, name: id, owner_id: 'u_manager', organization_id: 'org_1' }, SYSTEM);
    engine = ql;
    return ql;
}

const declared = CHANGE_OWNER_NOTIFICATION_TOPIC_DESCRIPTOR.variables.map((v) => v.name);

describe('the Change Owner topic the registry describes', () => {
    it('declares exactly the payload members the single and the bulk notice send, and each renders to the value sent', async () => {
        const ql = await boot();
        const service = new MessagingService({ logger: silent });
        const emitted: EmitInput[] = [];
        const messaging = {
            emit: (input: EmitInput) => {
                emitted.push(input);
                return service.emit(input);
            },
        };

        await changeRecordOwner(ql as any, 'lead', 'l1', { ownerId: 'u_next' }, CALLER, { notify: true, messaging });
        await changeRecordsOwner(ql as any, 'lead', ['l2', 'l3'], { ownerId: 'u_next' }, CALLER, { notify: true, messaging });

        // The records really moved: the notices are the ones a real write sends.
        const rows = await ql.find('lead', { where: {}, fields: ['id', 'owner_id'] }, SYSTEM);
        expect(rows.map((r: any) => r.owner_id)).toEqual(['u_next', 'u_next', 'u_next']);

        expect(emitted.map((e) => e.topic)).toEqual([CHANGE_OWNER_NOTIFICATION_TOPIC, CHANGE_OWNER_NOTIFICATION_TOPIC]);
        for (const e of emitted) {
            const payload = e.payload as Record<string, unknown>;
            expect(Object.keys(payload).sort()).toEqual([...declared].sort());
            // The context `renderNotification` builds: the members, and the payload under `payload`.
            const context = { ...payload, payload };
            for (const name of declared) {
                const value = String(payload[name]);
                expect(value.length, name).toBeGreaterThan(0);
                expect(interpolate(`{{ ${name} }}`, context), name).toBe(value);
                expect(interpolate(`{{ payload.${name} }}`, context), name).toBe(value);
            }
        }
        // What a template reads, spelled out once: the ids comma-separated, as the variable says.
        const bulk = emitted[1]!.payload as Record<string, unknown>;
        expect(interpolate('{{ object }}: {{ recordIds }}', { ...bulk, payload: bulk })).toBe('lead: l2,l3');
    });

    it("renders its name, description and variables from the bundle in each of its languages", () => {
        const service = new MessagingService({ logger: silent });
        // The registry refuses a malformed descriptor with a TypeError: this call is the shape check.
        service.registerNotificationTopics([CHANGE_OWNER_NOTIFICATION_TOPIC_DESCRIPTOR]);
        const i18n = createMemoryI18n();
        for (const [locale, data] of Object.entries(MessagingTranslations)) i18n.loadTranslations(locale, data as Record<string, unknown>);

        const d = CHANGE_OWNER_NOTIFICATION_TOPIC_DESCRIPTOR;
        const id = (key: string) => key.replace(/^messages\./, '');
        const locales = Object.keys(MessagingTranslations);
        expect(locales).toHaveLength(11);
        for (const locale of locales) {
            const messages = (MessagingTranslations as Record<string, any>)[locale].messages as Record<string, string>;
            const [t] = service.notificationTopics.render(i18n as any, locale);
            expect(t!.topic).toBe(CHANGE_OWNER_NOTIFICATION_TOPIC);
            expect(t!.label, locale).toBe(messages[id(d.label.key)]);
            expect(t!.description, locale).toBe(messages[id(d.description.key)]);
            expect(t!.variables, locale).toEqual(d.variables.map((v) => ({ name: v.name, description: messages[id(v.description.key)] })));
            if (locale === 'en') {
                expect(t!.label).toBe(d.label.fallback);
                expect(t!.description).toBe(d.description.fallback);
            } else {
                // A translated text, not the English fallback served for a missing entry.
                expect(t!.label, locale).not.toBe(d.label.fallback);
                expect(t!.description, locale).not.toBe(d.description.fallback);
                for (const [i, v] of d.variables.entries()) expect(t!.variables![i]!.description, `${locale} ${v.name}`).not.toBe(v.description.fallback);
            }
        }
    });
});

describe('[#45075] the Change Owner notice on a deployment that defaults to Chinese', () => {
    it('names an object authored in English in the language each new owner reads', async () => {
        const ql = await boot();
        const emitted: EmitInput[] = [];
        const messaging = { emit: async (input: EmitInput) => { emitted.push(input); return { delivered: 1, enqueued: 0 }; } };
        await changeRecordOwner(ql as any, 'lead', 'l1', { ownerId: 'u_next' }, CALLER, { notify: true, messaging });
        await changeRecordsOwner(ql as any, 'lead', ['l2', 'l3'], { ownerId: 'u_next' }, CALLER, { notify: true, messaging });

        const i18n = createMemoryI18n();
        for (const [locale, data] of Object.entries(MessagingTranslations)) i18n.loadTranslations(locale, data as Record<string, unknown>);
        // The object is written in English and translated to Chinese: there is no `en` row.
        i18n.loadTranslations('zh-CN', { objects: { lead: { label: '线索' } } });
        i18n.setDefaultLocale('zh-CN');
        i18n.setFallbackLocale('zh-CN');
        // The in-memory service declares no `getFallbackLocale()`; the file-backed one does.
        const service = Object.assign(i18n, { getFallbackLocale: (): string | undefined => 'zh-CN' });
        const renderer = new NotificationTextRenderer({ getData: () => ql as any, getI18n: () => service as any });
        const titlesIn = (locale: string) => emitted.map((e) => renderer.render(
            e.keyedText as NotificationTextKeys, { title: String(e.payload!.title), body: '' }, locale,
        ).title);

        expect(titlesIn('en')).toEqual(['You are now the owner of this Lead record', 'You are now the owner of 2 Lead records']);
        expect(titlesIn('zh-CN')).toEqual(['您现在是这条线索记录的负责人', '您现在是 2 条线索记录的负责人']);
    });
});
