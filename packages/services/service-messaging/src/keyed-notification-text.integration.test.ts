// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#24978] A notification whose text is keyed (`EmitInput.keyedText`) reaches
 * each recipient in that recipient's language, rendered at delivery; one whose
 * text is not keyed reaches them exactly as before.
 *
 * ## What was measured
 *
 * `emit()` took the text a recipient reads only as `payload.title` /
 * `payload.body`, literals the producer built before any recipient existed. On
 * HotCRM every approval notification reached a zh-CN approver in English.
 *
 * ## What this pins, on a real `ObjectQL` over `SqlDriver` (better-sqlite3)
 *
 * With the kernel's own in-memory `i18n` service holding the catalog, the real
 * `MessagingService`, the real inbox, email and SMS channels (fake transports),
 * the real SQL outbox and the real dispatcher:
 *
 *  - a zh-CN recipient gets the zh-CN sentence, its object label included
 *    (a keyed param), on the inline fan-out and on every channel of the
 *    durable path — and a bare `zh` reaches the `zh-CN` pack;
 *  - a recipient with no locale gets the deployment default's sentence;
 *  - a key with no entry in the recipient's locale falls back as designed: to
 *    the catalog's declared fallback locale when the deployment declares one,
 *    else to the emitter's literal — and a key no locale holds is the literal;
 *  - a literal-only emit is byte-unchanged: the same inbox row, mail, text and
 *    delivery snapshot as a service with no renderer at all, and no locale read;
 *  - each item of a digest is rendered in its recipient's language, and so
 *    is the heading of a digest of two or more (#25015), from this service's
 *    own bundle: the recipient's locale, then the deployment default, then the
 *    English literal — while a one-item digest keeps its item's own title;
 *  - the snapshot reserves `keyedText`: a producer payload member of that name
 *    is never rendered, and a malformed `keyedText` is refused before anything
 *    is written.
 */

import { describe, it, expect, afterEach } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import { SqlDriver } from '@objectstack/driver-sql';
import { createMemoryI18n } from '@objectstack/core';
import { SysNotification } from '@objectstack/platform-objects';
import { MessagingService, NOTIFICATION_EVENT_OBJECT, type EmitInput } from './messaging-service.js';
import { createInboxChannel, INBOX_OBJECT, INBOX_TEXT_KEYS_FIELD } from './inbox-channel.js';
import { installInboxReaderLocale } from './inbox-reader-locale.js';
import { createEmailChannel } from './email-channel.js';
import { createSmsChannel } from './sms-channel.js';
import { createPushChannel, type PushSenderSurface } from './push-channel.js';
import { NotificationTemplateStore } from './template-renderer.js';
import { SqlNotificationOutbox, DELIVERY_OBJECT } from './sql-outbox.js';
import { MemoryNotificationOutbox } from './memory-outbox.js';
import { NotificationDispatcher } from './dispatcher.js';
import { NotificationTextRenderer, readNotificationTextKeys, type NotificationTextKeys } from './notification-text.js';
import { translateMetadataDocument, translatePermissionSet, translatePosition } from '@objectstack/spec/system';
import { DIGEST_HEADING_KEY } from './digest-render.js';
import { MessagingTranslations } from './translations/index.js';
import { enMessages as messagingEnMessages, messagingMessages } from './translations/messages.js';
import type { PreferenceResolver } from './preference-resolver.js';
import { installMemberships } from './default-organization.testkit.js';
import {
    InboxMessage,
    NotificationDelivery,
    NotificationPreference,
    NotificationReceipt,
    NotificationTemplate,
    UserDevice,
} from './objects/index.js';

const SYSTEM = { context: { isSystem: true } as ExecutionContext };
const ORG = 'org_1';

// Declared as the platform declares them (better-auth owns both tables), with
// the columns the channels read off a recipient: address, number, locale.
const SYS_ORGANIZATION = { name: 'sys_organization', label: 'Organization', managedBy: 'better-auth', fields: { name: { type: 'text', label: 'Name' } } };
const SYS_USER = {
    name: 'sys_user', label: 'User', managedBy: 'better-auth',
    fields: {
        name: { type: 'text', label: 'Name' },
        email: { type: 'text', label: 'Email' },
        phone_number: { type: 'text', label: 'Phone' },
        locale: { type: 'text', label: 'Locale' },
    },
};

const USERS = [
    { id: 'u_zh', name: 'Zhang', email: 'zhang@example.com', phone_number: '+8613800000001', locale: 'zh-CN' },
    { id: 'u_bare_zh', name: 'Zhou', email: 'zhou@example.com', phone_number: '+8613800000002', locale: 'zh' },
    { id: 'u_en', name: 'Ada', email: 'ada@example.com', phone_number: '+15550000001', locale: 'en' },
    { id: 'u_ja', name: 'Sato', email: 'sato@example.com', phone_number: '+81300000001', locale: 'ja-JP' },
    { id: 'u_none', name: 'Nobody', email: 'nobody@example.com', phone_number: '+15550000002' },
    // A language no pack in this deployment holds (Italian is not a platform-table language).
    { id: 'u_it', name: 'Rossi', email: 'rossi@example.com', phone_number: '+390600000001', locale: 'it-IT' },
    // A regional tag of a platform-table language: the messaging bundle ships `fr` (#30512).
    { id: 'u_fr', name: 'Dupont', email: 'dupont@example.com', phone_number: '+33100000001', locale: 'fr-FR' },
];

/** The catalog, as a producer's translation bundle would contribute it. */
const CATALOG: Record<string, Record<string, unknown>> = {
    en: {
        messages: { orderShippedTitle: 'Order shipped', orderShippedBody: 'Your {{object}} {{record}} is on its way.' },
    },
    'zh-CN': {
        messages: { orderShippedTitle: '订单已发货', orderShippedBody: '您的{{object}} {{record}} 已发出。' },
        objects: { crm_order: { label: '订单' } },
    },
    // ja-JP holds an object label and NO message entries — the "no entry in
    // the recipient's locale" leg.
    'ja-JP': {
        objects: { crm_order: { label: '注文' } },
    },
};

const KEYED = {
    titleKey: 'messages.orderShippedTitle',
    bodyKey: 'messages.orderShippedBody',
    params: { object: { key: 'objects.crm_order.label', fallback: 'Order' }, record: 'O_7' },
} as const;

/** The literal the emitter carries — what a recipient reads when nothing can be rendered. */
const LITERAL = { title: 'Order shipped', body: 'Your Order O_7 is on its way.' };
const ZH = { title: '订单已发货', body: '您的订单 O_7 已发出。' };

function recordingLogger() {
    const warnings: string[] = [];
    const logger: any = {
        info: () => {}, error: () => {}, debug: () => {},
        warn: (...args: unknown[]) => { warnings.push(args.map(String).join(' ')); },
    };
    logger.child = () => logger;
    return { logger, warnings };
}

let engine: ObjectQL | undefined;

afterEach(async () => {
    try { await engine?.destroy(); } catch { /* noop */ }
    engine = undefined;
});

/** A real engine on the `single` posture with one organization and the five recipients. */
async function boot(): Promise<ObjectQL> {
    const ql = new ObjectQL();
    ql.registerDriver(new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true }), true);
    await ql.init();
    for (const def of [
        SYS_ORGANIZATION, SYS_USER, SysNotification, InboxMessage, NotificationReceipt,
        NotificationDelivery, NotificationPreference, NotificationTemplate, UserDevice,
    ]) {
        ql.registry.registerObject(def as any, '@objectstack/service-messaging');
    }
    await ql.syncSchemas();
    ql.setTenancyPostureProvider(() => 'single');
    await ql.insert('sys_organization', { id: ORG, name: ORG }, SYSTEM);
    for (const u of USERS) await ql.insert('sys_user', u, SYSTEM);
    // An in-app message reaches members of its own organization only.
    await installMemberships(ql as never, USERS.map((u) => u.id), ORG);
    engine = ql;
    return ql;
}

/**
 * The kernel's in-memory i18n service with {@link CATALOG} loaded — and, with
 * `messagingBundle`, this service's own `MessagingTranslations` too, loaded the
 * way the plugin's `kernel:ready` hook loads it.
 */
function catalog(opts: { defaultLocale?: string; fallbackLocale?: string; messagingBundle?: boolean } = {}) {
    const i18n = createMemoryI18n();
    for (const [locale, data] of Object.entries(CATALOG)) i18n.loadTranslations(locale, data);
    if (opts.messagingBundle) {
        for (const [locale, data] of Object.entries(MessagingTranslations)) {
            i18n.loadTranslations(locale, data as Record<string, unknown>);
        }
    }
    if (opts.defaultLocale) i18n.setDefaultLocale(opts.defaultLocale);
    if (opts.fallbackLocale) i18n.setFallbackLocale(opts.fallbackLocale);
    return i18n;
}

/** Counts the `sys_user` locale reads the renderer makes. */
function countingData(ql: ObjectQL) {
    let localeReads = 0;
    const data = new Proxy(ql as any, {
        get(target, prop, receiver) {
            if (prop === 'findOne') {
                return async (...args: Parameters<ObjectQL['findOne']>) => {
                    const [object, query] = args;
                    const fields: unknown = query?.fields;
                    if (object === 'sys_user' && Array.isArray(fields) && fields.length === 1 && fields[0] === 'locale') localeReads += 1;
                    return target.findOne(...args);
                };
            }
            const value = Reflect.get(target, prop, receiver);
            return typeof value === 'function' ? value.bind(target) : value;
        },
    });
    return { data, localeReads: () => localeReads };
}

interface Composition {
    messaging: MessagingService;
    mail: any[];
    texts: any[];
    warnings: string[];
    localeReads: () => number;
    dispatcher?: NotificationDispatcher;
    textRenderer?: NotificationTextRenderer;
}

/**
 * The plugin's composition, by hand: ONE renderer handed to the service and to
 * the dispatcher, and the inbox / email / SMS channels on fake transports.
 * `renderer: false` composes no renderer at all — the service as it was before
 * keyed text existed, for the byte-unchanged control.
 */
function compose(
    ql: ObjectQL,
    opts: {
        i18n?: ReturnType<typeof catalog>;
        deploymentDefault?: string | ((organizationId?: string) => Promise<string | undefined>);
        renderer?: boolean;
        outbox?: 'sql' | 'memory';
        preferenceResolver?: PreferenceResolver;
    } = {},
): Composition {
    const { logger, warnings } = recordingLogger();
    const { data, localeReads } = countingData(ql);
    const getData = () => data;
    const i18n = opts.i18n ?? catalog();
    const textRenderer = opts.renderer === false ? undefined : new NotificationTextRenderer({
        getData,
        getI18n: () => i18n,
        getDefaultLocale: (organizationId) => typeof opts.deploymentDefault === 'function'
            ? opts.deploymentDefault(organizationId)
            : opts.deploymentDefault,
        logger,
    });
    const outbox = opts.outbox === 'sql'
        ? new SqlNotificationOutbox(ql as any, { partitionCount: 1 })
        : opts.outbox === 'memory' ? new MemoryNotificationOutbox(1) : undefined;
    const messaging = new MessagingService({
        logger, getData, textRenderer, outbox,
        ...(opts.preferenceResolver ? { preferenceResolver: opts.preferenceResolver } : {}),
    });
    const mail: any[] = [];
    const texts: any[] = [];
    const store = new NotificationTemplateStore({ getData });
    messaging.registerChannel(createInboxChannel({ getData }));
    messaging.registerChannel(createEmailChannel({
        getEmail: () => ({ async send(input: any) { mail.push(input); return { id: `mail_${mail.length}` }; } }),
        getData, store,
    }));
    messaging.registerChannel(createSmsChannel({
        getSms: () => ({ async send(input: any) { texts.push(input); return { messageId: `sms_${texts.length}` }; } }),
        getData, store,
    }));
    const dispatcher = outbox
        ? new NotificationDispatcher({
            nodeId: 'node-test', outbox, channels: messaging, channelContext: { logger },
            partitionCount: 1, intervalMs: 10_000, textRenderer,
        })
        : undefined;
    return { messaging, mail, texts, warnings, localeReads, dispatcher, textRenderer };
}

async function inboxOf(ql: ObjectQL, userId: string): Promise<Array<{ title: string; body_md: string }>> {
    const rows = (await ql.find(INBOX_OBJECT, { where: { user_id: userId }, fields: ['title', 'body_md'] }, SYSTEM)) ?? [];
    return rows.map((r: any) => ({ title: r.title, body_md: r.body_md }));
}

const emitTo = (audience: string[], over: Partial<EmitInput> = {}): EmitInput => ({
    topic: 'order.shipped', audience, organizationId: ORG, channels: ['inbox'],
    payload: { ...LITERAL }, keyedText: KEYED, ...over,
});

describe('#24978 — keyed notification text, inline fan-out', () => {
    it('a zh-CN recipient gets the zh-CN sentence, object label included; a bare `zh` reaches the zh-CN pack', async () => {
        const ql = await boot();
        const { messaging, localeReads } = compose(ql);

        const result = await messaging.emit(emitTo(['u_zh', 'u_bare_zh', 'u_en']));

        expect(result.delivered).toBe(3);
        expect(await inboxOf(ql, 'u_zh')).toEqual([{ title: ZH.title, body_md: ZH.body }]);
        expect(await inboxOf(ql, 'u_bare_zh')).toEqual([{ title: ZH.title, body_md: ZH.body }]);
        // The control: the same emit reads in English for the English recipient.
        expect(await inboxOf(ql, 'u_en')).toEqual([{ title: LITERAL.title, body_md: LITERAL.body }]);
        // One locale read per recipient, not per channel.
        expect(localeReads()).toBe(3);
    });

    it('a recipient with no locale gets the deployment default', async () => {
        const ql = await boot();
        const { messaging } = compose(ql, { deploymentDefault: 'zh-CN' });

        await messaging.emit(emitTo(['u_none', 'u_en']));

        expect(await inboxOf(ql, 'u_none')).toEqual([{ title: ZH.title, body_md: ZH.body }]);
        // The recipient's own locale outranks the deployment default.
        expect(await inboxOf(ql, 'u_en')).toEqual([{ title: LITERAL.title, body_md: LITERAL.body }]);
    });

    it('[#47335] the durable path asks the default of the delivery row\'s organization', async () => {
        const ql = await boot();
        const { messaging, dispatcher } = compose(ql, {
            outbox: 'sql',
            deploymentDefault: async (organizationId) => (organizationId === ORG ? 'zh-CN' : 'en'),
        });

        await messaging.emit(emitTo(['u_none']));
        await dispatcher!.tick();

        expect(await inboxOf(ql, 'u_none')).toEqual([{ title: ZH.title, body_md: ZH.body }]);
    });

    it("a key with no entry in the recipient's locale, and no declared fallback, delivers the literal — said once", async () => {
        const ql = await boot();
        const { messaging, warnings } = compose(ql);

        await messaging.emit(emitTo(['u_ja']));
        await messaging.emit(emitTo(['u_ja'], { dedupKey: 'again' }));

        // The object label HAS a ja-JP entry, but it fills a hole of a sentence
        // that was not rendered: the literal is the producer's whole text.
        expect(await inboxOf(ql, 'u_ja')).toEqual([
            { title: LITERAL.title, body_md: LITERAL.body },
            { title: LITERAL.title, body_md: LITERAL.body },
        ]);
        // Said once per key and locale, however many deliveries miss it — named by
        // the bundle the catalog holds it under, the platform table tag (`ja-JP` reads `ja`).
        expect(warnings.filter((w) => w.includes('messages.orderShippedBody') && w.includes("for 'ja'"))).toHaveLength(1);
    });

    it("a key with no entry in the recipient's locale falls to the catalog's declared fallback locale", async () => {
        const ql = await boot();
        // The deployment declares `en` as its fallback: the catalog's own
        // second leg answers, and the ja-JP object label still fills its hole.
        const { messaging } = compose(ql, { i18n: catalog({ fallbackLocale: 'en' }) });

        await messaging.emit(emitTo(['u_ja']));

        expect(await inboxOf(ql, 'u_ja')).toEqual([{ title: 'Order shipped', body_md: 'Your 注文 O_7 is on its way.' }]);
    });

    it('a key no locale holds delivers the literal, member by member', async () => {
        const ql = await boot();
        const { messaging, warnings } = compose(ql, { i18n: catalog({ fallbackLocale: 'en' }) });

        await messaging.emit(emitTo(['u_zh'], {
            keyedText: { titleKey: 'messages.orderShippedTitle', bodyKey: 'messages.noSuchSentence', params: KEYED.params },
        }));

        // The title renders; the body has no entry anywhere and is the literal.
        expect(await inboxOf(ql, 'u_zh')).toEqual([{ title: ZH.title, body_md: LITERAL.body }]);
        expect(warnings.some((w) => w.includes("'messages.noSuchSentence'"))).toBe(true);
    });

    it('a literal-only emit is byte-unchanged on every channel, and reads no locale', async () => {
        const run = async (renderer: boolean) => {
            const ql = await boot();
            const c = compose(ql, { renderer, deploymentDefault: 'zh-CN' });
            await c.messaging.emit({
                topic: 'order.shipped', audience: ['u_zh'], organizationId: ORG,
                channels: ['inbox', 'email', 'sms'], payload: { ...LITERAL },
            });
            const inbox = await ql.find(INBOX_OBJECT, { fields: ['user_id', 'topic', 'title', 'body_md', 'severity', 'action_url'] }, SYSTEM);
            const out = { inbox, mail: c.mail, texts: c.texts, localeReads: c.localeReads() };
            await ql.destroy();
            engine = undefined;
            return out;
        };
        const withRenderer = await run(true);
        const withoutRenderer = await run(false);

        expect(withRenderer).toEqual(withoutRenderer);
        expect(withRenderer.inbox).toEqual([expect.objectContaining({ title: LITERAL.title, body_md: LITERAL.body })]);
        expect(withRenderer.mail).toEqual([expect.objectContaining({ subject: LITERAL.title, text: LITERAL.body })]);
        expect(withRenderer.texts).toEqual([expect.objectContaining({ body: LITERAL.body })]);
        expect(withRenderer.localeReads).toBe(0);
    });
});

describe('#24978 — keyed notification text, durable path (SQL outbox + dispatcher)', () => {
    it('every channel delivers the zh-CN sentence; the stored snapshot carries the keys beside the literal', async () => {
        const ql = await boot();
        const { messaging, dispatcher, mail, texts } = compose(ql, { outbox: 'sql' });

        const result = await messaging.emit(emitTo(['u_zh', 'u_en'], { channels: ['inbox', 'email', 'sms'] }));
        expect(result.enqueued).toBe(6);

        // Stored as the keys and the literal — nothing is rendered at emit.
        const rows = (await ql.find(DELIVERY_OBJECT, { fields: ['recipient_id', 'payload'] }, SYSTEM)) as any[];
        expect(rows).toHaveLength(6);
        for (const row of rows) {
            const payload = typeof row.payload === 'string' ? JSON.parse(row.payload) : row.payload;
            expect(payload).toMatchObject({ ...LITERAL, keyedText: KEYED });
        }

        await dispatcher!.tick();

        expect(await inboxOf(ql, 'u_zh')).toEqual([{ title: ZH.title, body_md: ZH.body }]);
        expect(await inboxOf(ql, 'u_en')).toEqual([{ title: LITERAL.title, body_md: LITERAL.body }]);
        const mailTo = (address: string) => mail.filter((m) => m.to === address);
        expect(mailTo('zhang@example.com')).toEqual([expect.objectContaining({ subject: ZH.title, text: ZH.body })]);
        expect(mailTo('ada@example.com')).toEqual([expect.objectContaining({ subject: LITERAL.title, text: LITERAL.body })]);
        const textTo = (phone: string) => texts.filter((t) => t.to === phone);
        expect(textTo('+8613800000001')).toEqual([expect.objectContaining({ body: ZH.body })]);
        expect(textTo('+15550000001')).toEqual([expect.objectContaining({ body: LITERAL.body })]);
    });

    it('a literal-only snapshot carries no keyedText — and a producer payload member of that name is never rendered', async () => {
        const ql = await boot();
        const { messaging, dispatcher } = compose(ql, { outbox: 'sql' });

        await messaging.emit({
            topic: 'order.shipped', audience: ['u_zh'], organizationId: ORG, channels: ['inbox'],
            // A flow author's free-form payload can spell anything; this name
            // is the snapshot's, and the producer's value is dropped there.
            payload: { ...LITERAL, keyedText: KEYED },
        });
        const [row] = (await ql.find(DELIVERY_OBJECT, { fields: ['payload'] }, SYSTEM)) as any[];
        const payload = typeof row.payload === 'string' ? JSON.parse(row.payload) : row.payload;
        expect(payload).not.toHaveProperty('keyedText');

        await dispatcher!.tick();
        expect(await inboxOf(ql, 'u_zh')).toEqual([{ title: LITERAL.title, body_md: LITERAL.body }]);
    });

    it("each item of a digest is rendered in its recipient's language", async () => {
        const ql = await boot();
        // Every recipient batches this topic into one window.
        const preferenceResolver = {
            async filter(recipients: string[], channels: string[]) {
                return recipients.map((recipient) => ({ recipient, channels, digest: { window: '2026-10-20' } }));
            },
        } as unknown as PreferenceResolver;
        const { messaging, dispatcher } = compose(ql, { outbox: 'memory', preferenceResolver });

        await messaging.emit(emitTo(['u_zh'], { dedupKey: 'a' }));
        await messaging.emit(emitTo(['u_zh'], {
            dedupKey: 'b',
            keyedText: { ...KEYED, params: { ...KEYED.params, record: 'O_8' } },
            payload: { title: LITERAL.title, body: 'Your Order O_8 is on its way.' },
        }));
        await dispatcher!.tick();

        const [digest] = (await ql.find(INBOX_OBJECT, { where: { user_id: 'u_zh' }, fields: ['title', 'body_md'] }, SYSTEM)) as any[];
        // The items are listed by their titles, each rendered in zh-CN.
        expect(digest.body_md).toBe(`• ${ZH.title}\n• ${ZH.title}`);
    });
});

describe("#25015 — a digest's heading is rendered in its recipient's language", () => {
    /** Every recipient batches every topic into one window, on the memory outbox. */
    const digestAll = {
        async filter(recipients: string[], channels: string[]) {
            return recipients.map((recipient) => ({ recipient, channels, digest: { window: '2026-10-20' } }));
        },
    } as unknown as PreferenceResolver;

    /** Emit `n` keyed notifications to `recipient` on `channels`, then run one dispatcher tick. */
    async function digestOf(
        ql: ObjectQL,
        c: Composition,
        recipient: string,
        n: number,
        channels: string[] = ['inbox'],
    ): Promise<Array<{ title: string; body_md: string }>> {
        for (let i = 0; i < n; i++) {
            await c.messaging.emit(emitTo([recipient], { dedupKey: `d${i}`, channels }));
        }
        await c.dispatcher!.tick();
        return inboxOf(ql, recipient);
    }

    it('a zh-CN recipient reads the heading in zh-CN, over items in zh-CN, on every channel', async () => {
        const ql = await boot();
        const c = compose(ql, { outbox: 'memory', preferenceResolver: digestAll, i18n: catalog({ messagingBundle: true }) });

        const inbox = await digestOf(ql, c, 'u_zh', 3, ['inbox', 'email']);

        expect(inbox).toEqual([{ title: '您有 3 条通知', body_md: `• ${ZH.title}\n• ${ZH.title}\n• ${ZH.title}` }]);
        expect(c.mail).toEqual([expect.objectContaining({ to: 'zhang@example.com', subject: '您有 3 条通知' })]);
    });

    it('the English recipient of the same digest reads the English sentence — the control', async () => {
        const ql = await boot();
        const c = compose(ql, { outbox: 'memory', preferenceResolver: digestAll, i18n: catalog({ messagingBundle: true }) });

        const [digest] = await digestOf(ql, c, 'u_en', 2);

        expect(digest.title).toBe('You have 2 notifications');
    });

    it('a recipient with no locale reads the deployment default', async () => {
        const ql = await boot();
        const c = compose(ql, {
            outbox: 'memory', preferenceResolver: digestAll, deploymentDefault: 'ja-JP',
            i18n: catalog({ messagingBundle: true, defaultLocale: 'ja-JP' }),
        });

        const [digest] = await digestOf(ql, c, 'u_none', 2);

        expect(digest.title).toBe('2 件の通知があります');
    });

    it("a recipient whose language no pack holds reads the deployment default's pack", async () => {
        const ql = await boot();
        const c = compose(ql, {
            outbox: 'memory', preferenceResolver: digestAll, deploymentDefault: 'zh-CN',
            i18n: catalog({ messagingBundle: true, defaultLocale: 'zh-CN' }),
        });

        const [digest] = await digestOf(ql, c, 'u_it', 2);

        expect(digest.title).toBe('您有 2 条通知');
    });

    it('a regional recipient language reads its platform-table pack (`fr-FR` reads `fr`, #30512)', async () => {
        const ql = await boot();
        const c = compose(ql, {
            outbox: 'memory', preferenceResolver: digestAll, deploymentDefault: 'zh-CN',
            i18n: catalog({ messagingBundle: true, defaultLocale: 'zh-CN' }),
        });

        const [digest] = await digestOf(ql, c, 'u_fr', 2);

        expect(digest.title).toBe('Vous avez 2 notifications');
    });

    it('when neither the recipient\'s language nor the deployment default has a pack, the English literal — said once', async () => {
        const ql = await boot();
        const c = compose(ql, {
            outbox: 'memory', preferenceResolver: digestAll, deploymentDefault: 'it-IT',
            i18n: catalog({ messagingBundle: true, defaultLocale: 'it-IT' }),
        });

        const [digest] = await digestOf(ql, c, 'u_it', 2);

        expect(digest.title).toBe('You have 2 notifications');
        expect(c.warnings.filter((w) => w.includes(`'${DIGEST_HEADING_KEY}'`) && w.includes('it-IT'))).toHaveLength(1);
    });

    it("a one-item digest keeps its item's own title, rendered in the recipient's language", async () => {
        const ql = await boot();
        const c = compose(ql, { outbox: 'memory', preferenceResolver: digestAll, i18n: catalog({ messagingBundle: true }) });

        const inbox = await digestOf(ql, c, 'u_zh', 1);

        expect(inbox).toEqual([{ title: ZH.title, body_md: `• ${ZH.title}` }]);
    });

    it('every shipped locale carries every messaging sentence, with the same holes, and the bundle serves them', async () => {
        const holes = (text: string) => [...text.matchAll(/\{\{(\w+)\}\}/g)].map((m) => m[1]).sort();
        expect(Object.keys(messagingMessages).sort()).toEqual(Object.keys(MessagingTranslations).sort());
        for (const [locale, messages] of Object.entries(messagingMessages)) {
            expect(Object.keys(messages).sort(), locale).toEqual(Object.keys(messagingEnMessages).sort());
            for (const [id, text] of Object.entries(messages)) {
                expect(holes(text), `${locale} ${id}`).toEqual(holes(messagingEnMessages[id as keyof typeof messagingEnMessages]));
            }
            expect(MessagingTranslations[locale]?.messages, locale).toEqual(messages);
        }
    });
});

describe('#24978 — the contract is closed', () => {
    it('a malformed keyedText is refused before anything is written', async () => {
        const ql = await boot();
        const { messaging } = compose(ql);
        const bad: unknown[] = [
            { title: 'messages.orderShippedTitle' },                          // undeclared member
            { titleKey: 'orderShippedTitle' },                                 // one segment never names an entry
            { titleKey: 'messages.orderShippedTitle', params: { 'a-b': 'x' } }, // a name no {{hole}} spells
            { titleKey: 'messages.orderShippedTitle', params: { object: { key: 'objects.crm_order.label' } } },
            { params: { record: 'O_7' } },                                     // names no key at all
        ];
        for (const keyedText of bad) {
            await expect(messaging.emit(emitTo(['u_zh'], { keyedText: keyedText as any })), JSON.stringify(keyedText))
                .rejects.toBeInstanceOf(TypeError);
        }
        expect(await ql.find(NOTIFICATION_EVENT_OBJECT, { fields: ['id'] }, SYSTEM)).toEqual([]);
    });
});

describe("a push reaches the recipient in the recipient's language, not in its device's locale", () => {
    type Pushed = Parameters<PushSenderSurface['send']>[0];

    /**
     * The real push channel over the real device registry (`sys_user_device`),
     * on a push-service double that records what each device token was sent.
     * Each recipient's phone is registered with a locale that is not the
     * recipient's own: the zh-CN user's phone in `en`, the `en` user's in
     * `zh-CN`, the user with no locale's in `ja-JP`.
     */
    async function withPush(c: Composition): Promise<Pushed[]> {
        const pushed: Pushed[] = [];
        c.messaging.registerChannel(createPushChannel({
            getPush: () => ({
                vendors: () => ['apns'],
                async send(m) { pushed.push(m); return { status: 'sent', messageId: `push_${pushed.length}` }; },
            }),
            devices: c.messaging,
        }));
        await c.messaging.registerDevice('u_zh', { token: 'tok-zh', platform: 'ios', deviceId: 'phone-zh', locale: 'en' });
        await c.messaging.registerDevice('u_en', { token: 'tok-en', platform: 'ios', deviceId: 'phone-en', locale: 'zh-CN' });
        await c.messaging.registerDevice('u_none', { token: 'tok-none', platform: 'ios', deviceId: 'phone-none', locale: 'ja-JP' });
        return pushed;
    }

    const toToken = (pushed: Pushed[], token: string) =>
        pushed.filter((m) => m.token === token).map((m) => ({ title: m.title, body: m.body }));

    it('the device row keeps the locale it was registered with — stored, and read by nothing on the way out', async () => {
        const ql = await boot();
        await withPush(compose(ql));
        const rows = (await ql.find('sys_user_device', { fields: ['user_id', 'locale'] }, SYSTEM)) as any[];
        expect(rows.map((r) => [r.user_id, r.locale]).sort()).toEqual([['u_en', 'zh-CN'], ['u_none', 'ja-JP'], ['u_zh', 'en']]);
    });

    it('inline fan-out: each phone gets its user\'s sentence, then the deployment default for a user with none', async () => {
        const ql = await boot();
        const c = compose(ql, { deploymentDefault: 'zh-CN' });
        const pushed = await withPush(c);

        await c.messaging.emit(emitTo(['u_zh', 'u_en', 'u_none'], { channels: ['push'] }));

        expect(toToken(pushed, 'tok-zh')).toEqual([ZH]);        // device says en
        expect(toToken(pushed, 'tok-en')).toEqual([LITERAL]);   // device says zh-CN
        expect(toToken(pushed, 'tok-none')).toEqual([ZH]);      // device says ja-JP; the deployment default wins
    });

    it('durable path (SQL outbox + dispatcher): the same, rendered at delivery', async () => {
        const ql = await boot();
        const c = compose(ql, { outbox: 'sql' });
        const pushed = await withPush(c);

        expect((await c.messaging.emit(emitTo(['u_zh', 'u_en'], { channels: ['push'] }))).enqueued).toBe(2);
        await c.dispatcher!.tick();

        expect(toToken(pushed, 'tok-zh')).toEqual([ZH]);
        expect(toToken(pushed, 'tok-en')).toEqual([LITERAL]);
    });
});

describe("#32240 — an inbox row reads in the READER's language", () => {
    /**
     * The plugin's composition plus the reader-locale middleware it installs on
     * `sys_inbox_message`, over the same renderer. The recipient is `u_none`:
     * no saved locale, and the deployment default is English — so the row is
     * stored in English, the showcase admin's case.
     */
    async function withReaderLocale(opts: { outbox?: 'sql' } = {}) {
        const ql = await boot();
        const c = compose(ql, { ...opts, deploymentDefault: 'en' });
        expect(installInboxReaderLocale(ql, c.textRenderer!)).toBe(true);
        return { ql, c };
    }

    /** What a signed-in reader whose request resolved `locale` reads of `userId`'s inbox. */
    async function readAs(
        ql: ObjectQL,
        userId: string,
        locale: string | undefined,
        fields: string[] = ['title', 'body_md'],
    ): Promise<Array<Record<string, unknown>>> {
        const context = { userId, ...(locale ? { locale } : {}) } as ExecutionContext;
        return ((await ql.find(INBOX_OBJECT, { where: { user_id: userId }, fields }, { context })) ?? []) as any[];
    }

    const storedKeysOf = async (ql: ObjectQL, userId: string) => {
        const [row] = (await ql.find(INBOX_OBJECT, { where: { user_id: userId }, fields: [INBOX_TEXT_KEYS_FIELD] }, SYSTEM)) as any[];
        const raw = row?.[INBOX_TEXT_KEYS_FIELD];
        return typeof raw === 'string' ? JSON.parse(raw) : raw ?? null;
    };

    it('inline fan-out: stored in English with its keys; a zh-CN reader reads Chinese, an en reader English', async () => {
        const { ql, c } = await withReaderLocale();

        expect((await c.messaging.emit(emitTo(['u_none']))).delivered).toBe(1);

        // At rest: the delivery-time text, as before, and the keys beside it.
        expect(await inboxOf(ql, 'u_none')).toEqual([{ title: LITERAL.title, body_md: LITERAL.body }]);
        expect(await storedKeysOf(ql, 'u_none')).toEqual(KEYED);

        expect(await readAs(ql, 'u_none', 'zh-CN')).toEqual([{ title: ZH.title, body_md: ZH.body }]);
        expect(await readAs(ql, 'u_none', 'en')).toEqual([{ title: LITERAL.title, body_md: LITERAL.body }]);
        // A bare `zh` negotiates to the zh-CN pack, as at delivery.
        expect(await readAs(ql, 'u_none', 'zh')).toEqual([{ title: ZH.title, body_md: ZH.body }]);
        // A read that carries no locale is served the stored text.
        expect(await readAs(ql, 'u_none', undefined)).toEqual([{ title: LITERAL.title, body_md: LITERAL.body }]);
    });

    it('durable path (SQL outbox + dispatcher): the same', async () => {
        const { ql, c } = await withReaderLocale({ outbox: 'sql' });

        expect((await c.messaging.emit(emitTo(['u_none']))).enqueued).toBe(1);
        await c.dispatcher!.tick();

        expect(await storedKeysOf(ql, 'u_none')).toEqual(KEYED);
        expect(await readAs(ql, 'u_none', 'zh-CN')).toEqual([{ title: ZH.title, body_md: ZH.body }]);
        expect(await readAs(ql, 'u_none', 'en')).toEqual([{ title: LITERAL.title, body_md: LITERAL.body }]);
    });

    it('a row without keys reads its stored text unchanged, in every locale', async () => {
        const { ql, c } = await withReaderLocale();

        await c.messaging.emit({
            topic: 'order.shipped', audience: ['u_none'], organizationId: ORG, channels: ['inbox'],
            payload: { ...LITERAL },
        });

        expect(await storedKeysOf(ql, 'u_none')).toBeNull();
        expect(await readAs(ql, 'u_none', 'zh-CN')).toEqual([{ title: LITERAL.title, body_md: LITERAL.body }]);
    });

    it("a producer payload member named keyedText is never stored as the row's keys (inline fan-out)", async () => {
        const { ql, c } = await withReaderLocale();

        await c.messaging.emit({
            topic: 'order.shipped', audience: ['u_none'], organizationId: ORG, channels: ['inbox'],
            payload: { ...LITERAL, keyedText: KEYED },
        });

        expect(await storedKeysOf(ql, 'u_none')).toBeNull();
        expect(await readAs(ql, 'u_none', 'zh-CN')).toEqual([{ title: LITERAL.title, body_md: LITERAL.body }]);
    });

    it('a projection naming only the title gets the rendered title, and no keys column it did not ask for', async () => {
        const { ql, c } = await withReaderLocale();

        await c.messaging.emit(emitTo(['u_none']));

        expect(await readAs(ql, 'u_none', 'zh-CN', ['title'])).toEqual([{ title: ZH.title }]);
    });

    it("a locale the catalog cannot answer is served the stored text, member by member", async () => {
        const { ql, c } = await withReaderLocale();

        await c.messaging.emit(emitTo(['u_none']));

        // ja-JP holds the object label and no message entries: nothing renders.
        expect(await readAs(ql, 'u_none', 'ja-JP')).toEqual([{ title: LITERAL.title, body_md: LITERAL.body }]);
    });
});

/**
 * [#35384] The typed object-label param, `{ object, fallback }`: an
 * object's label is METADATA, so it is resolved as `GET /meta/object/:name`
 * serves it — `translateObject` over the object's served definition and its
 * packaged base, with the metadata route's resolve options (the recipient's
 * negotiated locale, the declared fallback chain, the declared `sourceLocale`
 * else `defaultLocale`) — on the inline fan-out, on the durable path and on
 * the inbox reader's render. The `{ key, fallback }` param keeps its `t()`
 * reading, so a row stored before the typed param existed renders as it did.
 *
 * The deployment: authored in English (`sourceLocale: 'en'`), defaulting its
 * users to Chinese (`defaultLocale` and the declared fallback `zh-CN`), with a
 * `zh-CN` pack holding the object's label. `t('objects.crm_deal.label', 'en')`
 * falls to the `zh-CN` row. The oracle is `/meta`'s own call,
 * `translateMetadataDocument('object', served, bundle, { …options, packagedBase })`.
 */
describe('#35384 — an object label param reads as /meta serves the object', () => {
    const DEAL_CATALOG: Record<string, Record<string, unknown>> = {
        en: { messages: { dealTitle: 'Approval requested', dealBody: 'Your {{object}} {{record}} awaits approval.' } },
        'zh-CN': {
            messages: { dealTitle: '审批请求', dealBody: '您的{{object}} {{record}} 待审批。' },
            objects: { crm_deal: { label: '商机' } },
        },
    };
    const TYPED: NotificationTextKeys = {
        titleKey: 'messages.dealTitle',
        bodyKey: 'messages.dealBody',
        params: { object: { object: 'crm_deal', fallback: 'Opportunity' }, record: 'D_1' },
    };
    const LEGACY: NotificationTextKeys = {
        ...TYPED,
        params: { object: { key: 'objects.crm_deal.label', fallback: 'Opportunity' }, record: 'D_1' },
    };
    const DEAL_LITERAL = { title: 'Approval requested', body: 'Your Opportunity D_1 awaits approval.' };
    const enBody = (label: string) => `Your ${label} D_1 awaits approval.`;
    const zhBody = (label: string) => `您的${label} D_1 待审批。`;

    /** The en-authored, zh-CN-default deployment's i18n service, as `AppPlugin` declares it. */
    function sourceLocaleI18n() {
        const i18n = createMemoryI18n();
        for (const [locale, data] of Object.entries(DEAL_CATALOG)) i18n.loadTranslations(locale, data);
        i18n.setDefaultLocale('zh-CN');
        i18n.setFallbackLocale('zh-CN');
        i18n.setSourceLocale('en');
        // The served adapter's shape (`FileI18nAdapter`): the declared fallback, read back.
        return Object.assign(i18n, { getFallbackLocale: (): string | undefined => 'zh-CN' });
    }

    /** A real engine holding `crm_deal` as a package declares it, renamed by a code extension when `rename` is given. */
    async function bootDeal(rename?: string): Promise<ObjectQL> {
        const ql = await boot();
        ql.registry.registerObject(
            { name: 'crm_deal', label: 'Opportunity', fields: { name: { type: 'text', label: 'Name' } } } as never,
            'com.acme.crm', undefined, 'own',
        );
        if (rename) ql.registry.registerObjectExtension({ extend: 'crm_deal', label: rename } as never, 'com.acme.crm.custom');
        return ql;
    }

    /** What `GET /meta/object/crm_deal` serves as the label for a request in `locale`. */
    function metaLabel(ql: ObjectQL, locale: string): unknown {
        const i18n = sourceLocaleI18n();
        const bundle = Object.fromEntries(i18n.getLocales().map((code) => [code, i18n.getTranslations(code)]));
        return translateMetadataDocument('object', ql.getSchema('crm_deal') as never, bundle as never, {
            locale, fallbackChain: ['zh-CN'], defaultLocale: 'en',
            packagedBase: ql.registry.getPackagedObjectBase('crm_deal'),
        }).label;
    }

    const emitDeal = (audience: string[], keyedText: NotificationTextKeys, over: Partial<EmitInput> = {}): EmitInput => ({
        topic: 'deal.approval', audience, organizationId: ORG, channels: ['inbox'],
        payload: { ...DEAL_LITERAL }, keyedText, ...over,
    });

    it("the defect's precondition: t() answers an en reader with the zh-CN row, and so does the { key } param", async () => {
        const ql = await bootDeal();
        const i18n = sourceLocaleI18n();
        expect(i18n.t('objects.crm_deal.label', 'en')).toBe('商机');
        const c = compose(ql, { i18n });
        await c.messaging.emit(emitDeal(['u_en'], LEGACY));
        expect((await inboxOf(ql, 'u_en'))[0]?.body_md).toBe(enBody('商机'));
    });

    it('inline fan-out: an en recipient reads the authored label; CONTROL: a zh-CN recipient reads the zh-CN row', async () => {
        const ql = await bootDeal();
        const c = compose(ql, { i18n: sourceLocaleI18n() });
        await c.messaging.emit(emitDeal(['u_en', 'u_zh'], TYPED));
        expect(metaLabel(ql, 'en')).toBe('Opportunity');
        expect(metaLabel(ql, 'zh-CN')).toBe('商机');
        expect(await inboxOf(ql, 'u_en')).toEqual([{ title: 'Approval requested', body_md: enBody('Opportunity') }]);
        expect(await inboxOf(ql, 'u_zh')).toEqual([{ title: '审批请求', body_md: zhBody('商机') }]);
    });

    it('durable path (SQL outbox + dispatcher): the same, and the snapshot stores the typed param as emitted', async () => {
        const ql = await bootDeal();
        const c = compose(ql, { i18n: sourceLocaleI18n(), outbox: 'sql' });
        expect((await c.messaging.emit(emitDeal(['u_en', 'u_zh'], TYPED))).enqueued).toBe(2);
        const [row] = (await ql.find(DELIVERY_OBJECT, { fields: ['payload'] }, SYSTEM)) as any[];
        const payload = typeof row.payload === 'string' ? JSON.parse(row.payload) : row.payload;
        expect(payload.keyedText).toEqual(TYPED);
        await c.dispatcher!.tick();
        expect((await inboxOf(ql, 'u_en'))[0]?.body_md).toBe(enBody('Opportunity'));
        expect((await inboxOf(ql, 'u_zh'))[0]?.body_md).toBe(zhBody('商机'));
    });

    it('a renamed packaged object is named by its rename in every language, as /meta names it', async () => {
        const ql = await bootDeal('Deal');
        expect(metaLabel(ql, 'en')).toBe('Deal');
        expect(metaLabel(ql, 'zh-CN')).toBe('Deal');
        const c = compose(ql, { i18n: sourceLocaleI18n() });
        await c.messaging.emit(emitDeal(['u_en', 'u_zh'], TYPED));
        expect((await inboxOf(ql, 'u_en'))[0]?.body_md).toBe(enBody('Deal'));
        expect((await inboxOf(ql, 'u_zh'))[0]?.body_md).toBe(zhBody('Deal'));
    });

    it("the inbox reader's render resolves it the same way, in the READER's language", async () => {
        const ql = await bootDeal();
        const c = compose(ql, { i18n: sourceLocaleI18n(), deploymentDefault: 'zh-CN' });
        expect(installInboxReaderLocale(ql, c.textRenderer!)).toBe(true);
        await c.messaging.emit(emitDeal(['u_none'], TYPED));
        const readAs = async (locale: string) => ((await ql.find(
            INBOX_OBJECT, { where: { user_id: 'u_none' }, fields: ['body_md'] },
            { context: { userId: 'u_none', locale } as ExecutionContext },
        )) as any[]).map((r) => r.body_md);
        expect(await readAs('en')).toEqual([enBody('Opportunity')]);
        expect(await readAs('en-US')).toEqual([enBody('Opportunity')]);
        expect(await readAs('zh-CN')).toEqual([zhBody('商机')]);
    });

    it('never reads the label through t(): a service that cannot hand its translations over delivers the fallback', async () => {
        const ql = await bootDeal();
        const full = sourceLocaleI18n();
        const tOnly = { t: full.t.bind(full), getLocales: full.getLocales.bind(full) };
        const c = compose(ql, { i18n: tOnly as unknown as ReturnType<typeof catalog> });
        await c.messaging.emit(emitDeal(['u_zh'], TYPED));
        expect((await inboxOf(ql, 'u_zh'))[0]?.body_md).toBe(zhBody('Opportunity'));
    });

    it('the typed param is closed: a malformed one is refused before anything is written', async () => {
        const ql = await bootDeal();
        const { messaging } = compose(ql, { i18n: sourceLocaleI18n() });
        const bad: unknown[] = [
            { object: 'crm_deal' },                                        // no fallback
            { object: 'crm deal', fallback: 'Deal' },                      // not an object's API name
            { object: 'objects.crm_deal.label', fallback: 'Deal' },        // a catalog key is not a name
            { object: 'crm_deal', fallback: 'Deal', key: 'objects.crm_deal.label' }, // both shapes at once
            { object: 7, fallback: 'Deal' },
        ];
        for (const object of bad) {
            const keyedText = { ...TYPED, params: { object, record: 'D_1' } };
            await expect(messaging.emit(emitDeal(['u_zh'], keyedText as unknown as NotificationTextKeys)), JSON.stringify(object))
                .rejects.toBeInstanceOf(TypeError);
        }
        expect(await ql.find(NOTIFICATION_EVENT_OBJECT, { fields: ['id'] }, SYSTEM)).toEqual([]);
    });
});

/**
 * [#42617] The typed permission-set, position and field label params,
 * `{ permissionSet, fallback }`, `{ position, fallback }` and
 * `{ object, field, fallback }`: each label is METADATA, so it is resolved as
 * the metadata route serves its item (`translatePermissionSet` /
 * `translatePosition` over the authored label the producer read;
 * `translateObject` over the object's served field and packaged base), with
 * the same resolve options as the object label param, never by `t()`.
 *
 * The deployment of the #35384 pins: authored in English (`sourceLocale:
 * 'en'`), defaulting its users to Chinese (`defaultLocale` and the declared
 * fallback `zh-CN`), with a `zh-CN` pack holding the three labels. A `{ key }`
 * param asks `t()`, which answers the English reader with the `zh-CN` row; the
 * typed params answer the reader in the declared source locale with the
 * authored label. The oracle is the spec translators the metadata routes call.
 */
describe('#42617 — permission set, position and field label params read as /meta serves the item', () => {
    const ACCESS_CATALOG: Record<string, Record<string, unknown>> = {
        en: { messages: { accessTitle: 'Access', accessBody: 'Set {{set}}, position {{position}}, field {{field}}.' } },
        'zh-CN': {
            messages: { accessTitle: '访问', accessBody: '权限集{{set}}，岗位{{position}}，字段{{field}}。' },
            permissions: { crm_auditor: { label: '审计员' } },
            positions: { crm_rep: { label: '销售代表' } },
            objects: { crm_deal: { label: '商机', fields: { amount: { label: '金额' } } } },
        },
    };
    const TYPED: NotificationTextKeys = {
        titleKey: 'messages.accessTitle',
        bodyKey: 'messages.accessBody',
        params: {
            set: { permissionSet: 'crm_auditor', fallback: 'Auditor' },
            position: { position: 'crm_rep', fallback: 'Sales rep' },
            field: { object: 'crm_deal', field: 'amount', fallback: 'crm_deal.amount' },
        },
    };
    const LEGACY: NotificationTextKeys = {
        ...TYPED,
        params: {
            set: { key: 'permissions.crm_auditor.label', fallback: 'Auditor' },
            position: { key: 'positions.crm_rep.label', fallback: 'Sales rep' },
            field: { key: 'objects.crm_deal.fields.amount.label', fallback: 'crm_deal.amount' },
        },
    };
    const ACCESS_LITERAL = { title: 'Access', body: 'Set Auditor, position Sales rep, field Amount.' };
    const EN_BODY = 'Set Auditor, position Sales rep, field Amount.';
    const ZH_BODY = '权限集审计员，岗位销售代表，字段金额。';

    function sourceLocaleI18n() {
        const i18n = createMemoryI18n();
        for (const [locale, data] of Object.entries(ACCESS_CATALOG)) i18n.loadTranslations(locale, data);
        i18n.setDefaultLocale('zh-CN');
        i18n.setFallbackLocale('zh-CN');
        i18n.setSourceLocale('en');
        return Object.assign(i18n, { getFallbackLocale: (): string | undefined => 'zh-CN' });
    }

    async function bootDeal(): Promise<ObjectQL> {
        const ql = await boot();
        ql.registry.registerObject(
            { name: 'crm_deal', label: 'Opportunity', fields: { amount: { type: 'number', label: 'Amount' } } } as never,
            'com.acme.crm', undefined, 'own',
        );
        return ql;
    }

    /** What the metadata routes serve for each item to a request in `locale`: the oracle. */
    function metaLabels(ql: ObjectQL, locale: string): { set: unknown; position: unknown; field: unknown } {
        const i18n = sourceLocaleI18n();
        const bundle = Object.fromEntries(i18n.getLocales().map((code) => [code, i18n.getTranslations(code)])) as never;
        const options = { locale, fallbackChain: ['zh-CN'], defaultLocale: 'en' };
        const deal = translateMetadataDocument('object', ql.getSchema('crm_deal') as never, bundle, {
            ...options, packagedBase: ql.registry.getPackagedObjectBase('crm_deal'),
        }) as { fields: Record<string, { label?: unknown }> };
        return {
            set: translatePermissionSet({ name: 'crm_auditor', label: 'Auditor' }, bundle, options).label,
            position: translatePosition({ name: 'crm_rep', label: 'Sales rep' }, bundle, options).label,
            field: deal.fields.amount.label,
        };
    }

    const emitAccess = (audience: string[], keyedText: NotificationTextKeys, over: Partial<EmitInput> = {}): EmitInput => ({
        topic: 'access.notice', audience, organizationId: ORG, channels: ['inbox'],
        payload: { ...ACCESS_LITERAL }, keyedText, ...over,
    });

    it("the defect's precondition: t() answers an en reader with the zh-CN rows, and so does a { key } param", async () => {
        const ql = await bootDeal();
        const i18n = sourceLocaleI18n();
        expect(i18n.t('permissions.crm_auditor.label', 'en')).toBe('审计员');
        const c = compose(ql, { i18n });
        await c.messaging.emit(emitAccess(['u_en'], LEGACY));
        expect((await inboxOf(ql, 'u_en'))[0]?.body_md).toBe('Set 审计员, position 销售代表, field 金额.');
    });

    it('inline fan-out: a reader in the source locale reads the authored labels; CONTROL: a zh-CN reader reads the zh-CN rows', async () => {
        const ql = await bootDeal();
        expect(metaLabels(ql, 'en')).toEqual({ set: 'Auditor', position: 'Sales rep', field: 'Amount' });
        expect(metaLabels(ql, 'zh-CN')).toEqual({ set: '审计员', position: '销售代表', field: '金额' });
        const c = compose(ql, { i18n: sourceLocaleI18n() });
        await c.messaging.emit(emitAccess(['u_en', 'u_zh'], TYPED));
        expect(await inboxOf(ql, 'u_en')).toEqual([{ title: 'Access', body_md: EN_BODY }]);
        expect(await inboxOf(ql, 'u_zh')).toEqual([{ title: '访问', body_md: ZH_BODY }]);
    });

    it('durable path (SQL outbox + dispatcher): the same, and the snapshot stores the typed params as emitted', async () => {
        const ql = await bootDeal();
        const c = compose(ql, { i18n: sourceLocaleI18n(), outbox: 'sql' });
        expect((await c.messaging.emit(emitAccess(['u_en', 'u_zh'], TYPED))).enqueued).toBe(2);
        const [row] = (await ql.find(DELIVERY_OBJECT, { fields: ['payload'] }, SYSTEM)) as any[];
        const payload = typeof row.payload === 'string' ? JSON.parse(row.payload) : row.payload;
        expect(payload.keyedText).toEqual(TYPED);
        await c.dispatcher!.tick();
        expect((await inboxOf(ql, 'u_en'))[0]?.body_md).toBe(EN_BODY);
        expect((await inboxOf(ql, 'u_zh'))[0]?.body_md).toBe(ZH_BODY);
    });

    it("the inbox reader's render resolves them the same way, in the READER's language", async () => {
        const ql = await bootDeal();
        const c = compose(ql, { i18n: sourceLocaleI18n(), deploymentDefault: 'zh-CN' });
        expect(installInboxReaderLocale(ql, c.textRenderer!)).toBe(true);
        await c.messaging.emit(emitAccess(['u_none'], TYPED));
        const readAs = async (locale: string) => ((await ql.find(
            INBOX_OBJECT, { where: { user_id: 'u_none' }, fields: ['body_md'] },
            { context: { userId: 'u_none', locale } as ExecutionContext },
        )) as any[]).map((r) => r.body_md);
        expect(await readAs('en')).toEqual([EN_BODY]);
        expect(await readAs('zh-CN')).toEqual([ZH_BODY]);
    });

    it('never reads the labels through t(): a service that cannot hand its translations over delivers the fallbacks', async () => {
        const ql = await bootDeal();
        const full = sourceLocaleI18n();
        const tOnly = { t: full.t.bind(full), getLocales: full.getLocales.bind(full) };
        const c = compose(ql, { i18n: tOnly as unknown as ReturnType<typeof catalog> });
        await c.messaging.emit(emitAccess(['u_zh'], TYPED));
        expect((await inboxOf(ql, 'u_zh'))[0]?.body_md).toBe('权限集Auditor，岗位Sales rep，字段crm_deal.amount。');
    });

    it('a field the engine does not serve, with no catalog row, is its fallback', async () => {
        const ql = await bootDeal();
        const c = compose(ql, { i18n: sourceLocaleI18n() });
        const keyedText = { ...TYPED, params: { ...TYPED.params, field: { object: 'crm_deal', field: 'gone', fallback: 'crm_deal.gone' } } };
        await c.messaging.emit(emitAccess(['u_zh'], keyedText));
        expect((await inboxOf(ql, 'u_zh'))[0]?.body_md).toBe('权限集审计员，岗位销售代表，字段crm_deal.gone。');
    });

    it('each typed param is closed: a malformed one is refused before anything is written', async () => {
        const ql = await bootDeal();
        const { messaging } = compose(ql, { i18n: sourceLocaleI18n() });
        const bad: Array<[string, unknown]> = [
            ['set', { permissionSet: 'crm_auditor' }],                                      // no fallback
            ['set', { permissionSet: 'crm auditor', fallback: 'Auditor' }],                // not a name
            ['set', { permissionSet: 'permissions.crm_auditor.label', fallback: 'A' }],    // a catalog key is not a name
            ['set', { permissionSet: 'crm_auditor', fallback: 'A', key: 'permissions.crm_auditor.label' }],
            ['position', { position: 7, fallback: 'Sales rep' }],
            ['position', { position: 'crm_rep', fallback: 'Sales rep', object: 'crm_deal' }],
            ['field', { object: 'crm_deal', field: 'amount' }],                            // no fallback
            ['field', { field: 'amount', fallback: 'Amount' }],                            // no object
            ['field', { object: 'crm deal', field: 'amount', fallback: 'Amount' }],
            ['field', { object: 'crm_deal', field: 'crm_deal.amount', fallback: 'Amount' }],
            ['field', { object: 'crm_deal', field: 'amount', fallback: 'Amount', position: 'crm_rep' }],
        ];
        for (const [hole, param] of bad) {
            const keyedText = { ...TYPED, params: { ...TYPED.params, [hole]: param } };
            await expect(messaging.emit(emitAccess(['u_zh'], keyedText as unknown as NotificationTextKeys)), JSON.stringify(param))
                .rejects.toBeInstanceOf(TypeError);
        }
        expect(await ql.find(NOTIFICATION_EVENT_OBJECT, { fields: ['id'] }, SYSTEM)).toEqual([]);
    });
});

describe('#42617 — a keyed-sentence param: a catalog sentence with params of its own, read per recipient', () => {
    const SENTENCE_CATALOG: Record<string, Record<string, unknown>> = {
        en: {
            messages: {
                cellTitle: 'Access', cellBody: 'Cell {{cell}}; {{rows}}.', cellRow: 'row {{cell}}', cellSep: '; ',
                cellSentence: '{{object}} × {{operation}}', opCreate: 'Create',
            },
        },
        'zh-CN': {
            messages: {
                cellTitle: '访问', cellBody: '格子{{cell}}；{{rows}}。', cellRow: '行{{cell}}', cellSep: '；',
                cellSentence: '{{object}} × {{operation}}', opCreate: '创建',
            },
            objects: { crm_deal: { label: '商机' } },
        },
    };
    function sentenceI18n() {
        const i18n = createMemoryI18n();
        for (const [locale, data] of Object.entries(SENTENCE_CATALOG)) i18n.loadTranslations(locale, data);
        i18n.setDefaultLocale('zh-CN');
        i18n.setFallbackLocale('zh-CN');
        i18n.setSourceLocale('en');
        return Object.assign(i18n, { getFallbackLocale: (): string | undefined => 'zh-CN' });
    }
    async function bootDeal(): Promise<ObjectQL> {
        const ql = await boot();
        ql.registry.registerObject({ name: 'crm_deal', label: 'Opportunity', fields: { amount: { type: 'number' } } } as never, 'com.acme.crm', undefined, 'own');
        return ql;
    }
    const CELL = {
        key: 'messages.cellSentence',
        params: { object: { object: 'crm_deal', fallback: 'Deal' }, operation: { key: 'messages.opCreate', fallback: 'Create' } },
        fallback: 'Deal × Create',
    };
    const KEYED: NotificationTextKeys = {
        titleKey: 'messages.cellTitle',
        bodyKey: 'messages.cellBody',
        params: {
            cell: CELL,
            // As a list item's param, too.
            rows: { list: [{ key: 'messages.cellRow', params: { cell: CELL }, fallback: 'row Deal × Create' }], separator: { key: 'messages.cellSep', fallback: '; ' } },
        },
    };
    const LITERAL = { title: 'Access', body: 'Cell Deal × Create; row Deal × Create.' };
    const emitCell = (audience: string[], keyedText: NotificationTextKeys): EmitInput => ({
        topic: 'access.notice', audience, organizationId: ORG, channels: ['inbox'], payload: { ...LITERAL }, keyedText,
    });

    it('inline fan-out: each reader reads the sentence in their language, its own params resolved for them — the source-locale reader the authored label', async () => {
        const ql = await bootDeal();
        const c = compose(ql, { i18n: sentenceI18n() });
        await c.messaging.emit(emitCell(['u_en', 'u_zh'], KEYED));
        expect(await inboxOf(ql, 'u_en')).toEqual([{ title: 'Access', body_md: 'Cell Opportunity × Create; row Opportunity × Create.' }]);
        expect(await inboxOf(ql, 'u_zh')).toEqual([{ title: '访问', body_md: '格子商机 × 创建；行商机 × 创建。' }]);
    });

    it('durable path: the snapshot stores the sentence as emitted, and the dispatcher renders it per recipient', async () => {
        const ql = await bootDeal();
        const c = compose(ql, { i18n: sentenceI18n(), outbox: 'sql' });
        expect((await c.messaging.emit(emitCell(['u_en', 'u_zh'], KEYED))).enqueued).toBe(2);
        const [row] = (await ql.find(DELIVERY_OBJECT, { fields: ['payload'] }, SYSTEM)) as any[];
        expect((typeof row.payload === 'string' ? JSON.parse(row.payload) : row.payload).keyedText).toEqual(KEYED);
        await c.dispatcher!.tick();
        expect((await inboxOf(ql, 'u_zh'))[0]?.body_md).toBe('格子商机 × 创建；行商机 × 创建。');
    });

    it('a sentence with no entry in the reader\'s locale, nor the fallback one, is its fallback', async () => {
        const ql = await bootDeal();
        const c = compose(ql, { i18n: sentenceI18n() });
        const keyedText = { ...KEYED, params: { ...KEYED.params, cell: { ...CELL, key: 'messages.noSuchSentence' } } };
        await c.messaging.emit(emitCell(['u_zh'], keyedText));
        expect((await inboxOf(ql, 'u_zh'))[0]?.body_md).toBe('格子Deal × Create；行商机 × 创建。');
    });

    it('one level deep and closed: a malformed sentence param is refused before anything is written', async () => {
        const ql = await bootDeal();
        const { messaging } = compose(ql, { i18n: sentenceI18n() });
        const bad: unknown[] = [
            { ...CELL, params: { inner: CELL } },                                                       // a sentence in a sentence
            { ...CELL, params: { rows: KEYED.params!.rows } },                                          // a list in a sentence
            { key: 'messages.cellSentence', params: CELL.params },                                      // no fallback
            { params: CELL.params, fallback: 'Deal × Create' },                                         // no key
            { ...CELL, key: 'cellSentence' },                                                           // not a catalog key
            { ...CELL, params: ['crm_deal'] },                                                          // params not an object
            { ...CELL, params: { 'bad hole': 'x' } },                                                   // a hole no {{name}} spells
            { ...CELL, params: { object: { object: 'crm deal', fallback: 'Deal' } } },                  // a malformed leaf
            { ...CELL, object: 'crm_deal' },                                                            // an undeclared member
        ];
        for (const cell of bad) {
            await expect(messaging.emit(emitCell(['u_zh'], { ...KEYED, params: { cell } } as unknown as NotificationTextKeys)), JSON.stringify(cell))
                .rejects.toBeInstanceOf(TypeError);
        }
        // Inside a list item, a sentence's own params are one level deep too.
        const nested = { list: [{ key: 'messages.cellRow', params: { cell: { ...CELL, params: { inner: CELL } } }, fallback: 'row' }], separator: { key: 'messages.cellSep', fallback: '; ' } };
        await expect(messaging.emit(emitCell(['u_zh'], { ...KEYED, params: { rows: nested } } as unknown as NotificationTextKeys))).rejects.toBeInstanceOf(TypeError);
        expect(await ql.find(NOTIFICATION_EVENT_OBJECT, { fields: ['id'] }, SYSTEM)).toEqual([]);
    });

    it('a stored row whose sentence is nested two deep is delivered as its literal, as any malformed row is', () => {
        expect(readNotificationTextKeys(KEYED)).toEqual(KEYED);
        expect(readNotificationTextKeys({ ...KEYED, params: { cell: { ...CELL, params: { inner: CELL } } } })).toBeUndefined();
    });
});
