// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The task assignee's notice (`task.assigned`), end to end on a real engine:
 * platform-objects' `sys_task` after-write hooks, sending through this
 * service's single ingress (ADR-0030) into the in-app inbox.
 *
 *  - a task created for someone else lands in that person's inbox, in their
 *    language, and opens the task; one created for oneself (the assignee
 *    field's `current_user` default) tells nobody;
 *  - a reassignment tells the new assignee; an update that leaves the
 *    assignee as it was tells nobody;
 *  - a person who muted the topic is not told;
 *  - the topic's name, description and variables render from this package's
 *    bundle in each of its languages, translated.
 */

import { describe, it, expect, afterEach } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import { SqlDriver } from '@objectstack/driver-sql';
import { createMemoryI18n } from '@objectstack/core';
import {
    SysNotification,
    SysTask,
    installWorkObjectHooks,
    TASK_ASSIGNED_NOTIFICATION_TOPIC,
    TASK_ASSIGNED_NOTIFICATION_TOPIC_DESCRIPTOR,
} from '@objectstack/platform-objects';
import { MessagingService } from './messaging-service.js';
import { createInboxChannel, INBOX_OBJECT } from './inbox-channel.js';
import { NotificationTextRenderer } from './notification-text.js';
import { PREFERENCE_OBJECT } from './preference-resolver.js';
import { MessagingTranslations } from './translations/index.js';
import { InboxMessage, NotificationPreference, NotificationReceipt } from './objects/index.js';
import { installMemberships } from './default-organization.testkit.js';

const SYSTEM = { context: { isSystem: true } as ExecutionContext };
const ORG = 'org_1';
/** The owner, writing as themselves. */
const OWNER = { context: { userId: 'u_owner', tenantId: ORG } as ExecutionContext };

const SYS_ORGANIZATION = { name: 'sys_organization', label: 'Organization', managedBy: 'better-auth', fields: { name: { type: 'text', label: 'Name' } } };
const SYS_USER = {
    name: 'sys_user', label: 'User', managedBy: 'better-auth',
    fields: { name: { type: 'text', label: 'Name' }, locale: { type: 'text', label: 'Locale' } },
};
const USERS = [
    { id: 'u_owner', name: 'Owner', locale: 'en' },
    { id: 'u_zh', name: 'Zhang', locale: 'zh-CN' },
    { id: 'u_en', name: 'Ada', locale: 'en' },
];

const silent: any = { debug() {}, info() {}, warn() {}, error() {}, fatal() {}, child() { return silent; } };

let engine: ObjectQL | undefined;
afterEach(async () => {
    try { await engine?.destroy(); } catch { /* noop */ }
    engine = undefined;
});

function i18nWithBundle() {
    const i18n = createMemoryI18n();
    for (const [locale, data] of Object.entries(MessagingTranslations)) i18n.loadTranslations(locale, data as Record<string, unknown>);
    return i18n;
}

/** A real engine with the task object, its hooks installed the way PlatformObjectsPlugin installs them, and the in-app inbox. */
async function boot() {
    const ql = new ObjectQL({ logger: silent });
    ql.registerDriver(new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true }), true);
    await ql.init();
    for (const def of [SYS_ORGANIZATION, SYS_USER, SysNotification, InboxMessage, NotificationReceipt, NotificationPreference]) {
        ql.registry.registerObject(def as any, '@objectstack/service-messaging');
    }
    ql.registry.registerObject(SysTask as any, 'com.objectstack.platform.work');
    await ql.syncSchemas();
    ql.setTenancyPostureProvider(() => 'single');
    await ql.insert('sys_organization', { id: ORG, name: ORG }, SYSTEM);
    for (const u of USERS) await ql.insert('sys_user', u, SYSTEM);
    // An in-app message reaches members of its own organization only.
    await installMemberships(ql as never, USERS.map((u) => u.id), ORG);
    engine = ql;

    const getData = () => ql as any;
    const i18n = i18nWithBundle();
    const messaging = new MessagingService({
        logger: silent,
        getData,
        textRenderer: new NotificationTextRenderer({ getData, getI18n: () => i18n, getDefaultLocale: () => 'en', logger: silent }),
    });
    messaging.registerChannel(createInboxChannel({ getData }));
    installWorkObjectHooks(ql as any, 'com.objectstack.platform.work', { getMessaging: () => messaging as any, logger: silent });
    return { ql, messaging };
}

async function inboxOf(ql: ObjectQL, userId: string): Promise<Array<{ topic: string; title: string; action_url: string }>> {
    const rows = (await ql.find(INBOX_OBJECT, { where: { user_id: userId }, fields: ['topic', 'title', 'action_url'] }, SYSTEM)) ?? [];
    return rows.map((r: any) => ({ topic: r.topic, title: r.title, action_url: r.action_url }));
}

describe('the task assignee notice, on a real engine into the in-app inbox', () => {
    it('a task created for someone else reaches them in their language and opens the task; one created for oneself tells nobody', async () => {
        const { ql } = await boot();
        const task = await ql.insert('sys_task', { title: 'Call Acme', assignee_id: 'u_zh', organization_id: ORG }, OWNER);
        // No assignee named: the field's `current_user` default makes the writer the assignee.
        const own = await ql.insert('sys_task', { title: 'My own errand', organization_id: ORG }, OWNER);
        expect(own.assignee_id).toBe('u_owner');

        expect(await inboxOf(ql, 'u_zh')).toEqual([
            { topic: TASK_ASSIGNED_NOTIFICATION_TOPIC, title: '您被分配了一项任务：Call Acme', action_url: `/sys_task/${task.id}` },
        ]);
        expect(await inboxOf(ql, 'u_owner')).toEqual([]);
    });

    it('a reassignment tells the new assignee; an update that leaves the assignee as it was tells nobody', async () => {
        const { ql } = await boot();
        const task = await ql.insert('sys_task', { title: 'Call Acme', assignee_id: 'u_zh', organization_id: ORG }, OWNER);
        await ql.update('sys_task', { assignee_id: 'u_en' }, { where: { id: task.id }, ...OWNER } as never);
        await ql.update('sys_task', { assignee_id: 'u_en', status: 'in_progress' }, { where: { id: task.id }, ...OWNER } as never);
        await ql.update('sys_task', { title: 'Call Acme today' }, { where: { id: task.id }, ...OWNER } as never);

        expect(await inboxOf(ql, 'u_en')).toEqual([
            { topic: TASK_ASSIGNED_NOTIFICATION_TOPIC, title: 'You have been assigned a task: Call Acme', action_url: `/sys_task/${task.id}` },
        ]);
        // The first assignee heard once, at create, and nothing for the move away.
        expect((await inboxOf(ql, 'u_zh')).length).toBe(1);
    });

    it('a person who muted the topic is not told; the control, who did not, is', async () => {
        const { ql } = await boot();
        await ql.insert(PREFERENCE_OBJECT, { user_id: 'u_en', topic: TASK_ASSIGNED_NOTIFICATION_TOPIC, channel: 'inbox', enabled: false, organization_id: ORG }, SYSTEM);
        await ql.insert('sys_task', { title: 'Call Acme', assignee_id: 'u_en', organization_id: ORG }, OWNER);
        await ql.insert('sys_task', { title: 'Call Beta', assignee_id: 'u_zh', organization_id: ORG }, OWNER);

        expect(await inboxOf(ql, 'u_en')).toEqual([]);
        expect((await inboxOf(ql, 'u_zh')).map((r) => r.topic)).toEqual([TASK_ASSIGNED_NOTIFICATION_TOPIC]);
    });

    it('renders its name, description and variables from the bundle in each of its languages', () => {
        const service = new MessagingService({ logger: silent });
        // The registry refuses a malformed descriptor with a TypeError: this call is the shape check.
        service.registerNotificationTopics([TASK_ASSIGNED_NOTIFICATION_TOPIC_DESCRIPTOR]);
        const i18n = i18nWithBundle();
        const d = TASK_ASSIGNED_NOTIFICATION_TOPIC_DESCRIPTOR;
        const id = (key: string) => key.replace(/^messages\./, '');
        const locales = Object.keys(MessagingTranslations);
        expect(locales).toHaveLength(11);
        for (const locale of locales) {
            const messages = (MessagingTranslations as Record<string, any>)[locale].messages as Record<string, string>;
            const [t] = service.notificationTopics.render(i18n as any, locale);
            expect(t!.topic).toBe(TASK_ASSIGNED_NOTIFICATION_TOPIC);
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
