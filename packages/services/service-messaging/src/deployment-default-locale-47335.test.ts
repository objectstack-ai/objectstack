// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#47335] Setup → Company Settings → Language & Region → Default language
 * decides the language of a notification for a recipient who has picked none, on every channel.
 *
 * Driven through `MessagingServicePlugin` itself: the composition is where the
 * setting was lost, since the plugin asked only the i18n service, which knows
 * only the app's declared `i18n.defaultLocale`.
 */

import { describe, expect, it } from 'vitest';
import { createMemoryI18n } from '@objectstack/core';
import {
    assertEngineDeleteDispatch,
    assertEngineFindOnePredicate,
    assertEngineUpdateDispatch,
    type EngineDeleteDispatchInput,
    type EngineFindOneQueryInput,
    type EngineUpdateDispatchData,
    type EngineUpdateDispatchInput,
} from '@objectstack/metadata-core';
import { MessagingServicePlugin } from './messaging-service-plugin.js';
import type { MessagingService } from './messaging-service.js';

const ORG = 'org_1';
const KEYED = { titleKey: 'messages.shippedTitle', bodyKey: 'messages.shippedBody' } as const;
const EN = { title: 'Order shipped', body: 'It is on its way.' };
const ZH = { title: '订单已发货', body: '货物已发出。' };

type SettingsGet = (namespace: string, key: string, ctx?: { tenantId?: string }) => Promise<unknown>;

const setTo = (value: string, source = 'tenant'): SettingsGet => async () => ({ value, source });

/** The plugin over fake transports, with the two readers of the ladder registered as services. */
async function boot(opts: { get?: SettingsGet; appDefault?: string; userLocale?: string } = {}) {
    const inbox: any[] = [];
    const mail: any[] = [];
    const templates: any[] = [];
    const texts: any[] = [];
    const warnings: string[] = [];
    const user = {
        id: 'u_1', email: 'u1@example.com', phone_number: '+8613800000001',
        ...(opts.userLocale ? { locale: opts.userLocale } : {}),
    };
    const i18n = createMemoryI18n();
    i18n.loadTranslations('en', { messages: { shippedTitle: EN.title, shippedBody: EN.body } });
    i18n.loadTranslations('zh-CN', { messages: { shippedTitle: ZH.title, shippedBody: ZH.body } });
    if (opts.appDefault) i18n.setDefaultLocale(opts.appDefault);
    let settingsReads: Array<{ tenantId?: string } | undefined> = [];
    const services = new Map<string, unknown>([
        ['manifest', { register() {} }],
        ['i18n', i18n],
        ['data', {
            async insert(object: string, row: any) {
                if (object === 'sys_inbox_message') inbox.push(row);
                return { id: `row_${object}`, ...row };
            },
            async find() { return []; },
            async findOne(object: string, query?: EngineFindOneQueryInput) {
                assertEngineFindOnePredicate(object, query);
                return object === 'sys_user' ? user : null;
            },
            async update(_object: string, data: EngineUpdateDispatchData, options?: EngineUpdateDispatchInput) {
                assertEngineUpdateDispatch(data, options);
                return {};
            },
            async delete(_object: string, options?: EngineDeleteDispatchInput) {
                assertEngineDeleteDispatch(options);
                return {};
            },
        }],
        ['email', {
            async send(input: any) { mail.push(input); return { id: 'mail_1' }; },
            async sendTemplate(input: any) { templates.push({ face: 'email', locale: input.locale }); return { id: 'mail_2' }; },
            async renderTemplate(input: any) { templates.push({ face: 'inbox', locale: input.locale }); return { subject: 's', text: 't' }; },
        }],
        ['sms', { async send(input: any) { texts.push(input); return { messageId: 'sms_1' }; } }],
    ]);
    const get = opts.get;
    if (get) {
        services.set('settings', {
            get: (namespace: string, key: string, ctx?: { tenantId?: string }) => {
                if (namespace === 'localization' && key === 'locale') settingsReads.push(ctx);
                return get(namespace, key, ctx);
            },
        });
    }
    const ready: Array<() => Promise<void> | void> = [];
    const logger: any = {
        info() {}, error() {}, debug() {}, child: () => logger,
        warn: (message: string) => { warnings.push(String(message)); },
    };
    const ctx = {
        logger,
        getService: (name: string) => services.get(name),
        registerService: (name: string, service: unknown) => { services.set(name, service); },
        hook: (event: string, fn: () => Promise<void> | void) => { if (event === 'kernel:ready') ready.push(fn); },
    } as any;
    await new MessagingServicePlugin({ reliableDelivery: false }).init(ctx);
    for (const fn of ready) await fn();
    settingsReads = [];
    const messaging = services.get('messaging') as MessagingService;
    return {
        inbox, mail, templates, texts, warnings,
        settingsReads: () => settingsReads,
        /** One keyed notification to the one user, on the channels that carry text. */
        send: () => messaging.emit({
            topic: 'order.shipped', audience: ['u_1'], organizationId: ORG,
            channels: ['inbox', 'email', 'sms'], payload: { ...EN }, keyedText: KEYED,
        }),
        sendTemplate: () => messaging.emit({
            topic: 'order.shipped', audience: ['u_1'], organizationId: ORG,
            channels: ['inbox', 'email'], payload: { template: 'order_shipped' },
        }),
    };
}

describe('[#47335] the Default language set in Setup reaches a recipient who picked none', () => {
    it.each(['tenant', 'global', 'env'])('in the inbox, by mail and by text message (source %s)', async (source) => {
        const c = await boot({ get: setTo('zh-CN', source), appDefault: 'en' });
        await c.send();
        expect(c.inbox).toMatchObject([{ title: ZH.title, body_md: ZH.body }]);
        expect(c.mail).toMatchObject([{ subject: ZH.title }]);
        expect(JSON.stringify(c.texts)).toContain(ZH.body);
    });

    it('for a mail template, on both channels that render one', async () => {
        const c = await boot({ get: setTo('zh-CN'), appDefault: 'en' });
        await c.sendTemplate();
        expect(c.templates).toHaveLength(2);
        expect(c.templates).toEqual(expect.arrayContaining([
            { face: 'inbox', locale: 'zh-CN' }, { face: 'email', locale: 'zh-CN' },
        ]));
    });

    it("is read for the notification's own organization", async () => {
        const c = await boot({ get: async (_n, _k, ctx) => ({ value: ctx?.tenantId === ORG ? 'zh-CN' : 'en', source: 'tenant' }) });
        await c.send();
        expect(c.inbox).toMatchObject([{ title: ZH.title }]);
    });

    it('is read at each delivery, so a changed setting answers the next one', async () => {
        let value = 'en';
        const c = await boot({ get: async () => ({ value, source: 'tenant' }) });
        await c.send();
        value = 'zh-CN';
        await c.send();
        expect(c.inbox.map((row) => row.title)).toEqual([EN.title, ZH.title]);
    });

    it("CONTROL — the recipient's own language still wins, and costs no settings read", async () => {
        const c = await boot({ get: setTo('zh-CN'), userLocale: 'en' });
        await c.send();
        expect(c.inbox).toMatchObject([{ title: EN.title }]);
        expect(c.settingsReads()).toEqual([]);
    });

    it("CONTROL — a setting nobody touched, or no settings service, leaves the app's declared default", async () => {
        for (const get of [setTo('en-US', 'default'), undefined]) {
            const c = await boot({ get, appDefault: 'zh-CN' });
            await c.send();
            expect(c.inbox).toMatchObject([{ title: ZH.title }]);
        }
    });

    it("a settings read that fails costs the setting, never the delivery: the app's default answers and it is said", async () => {
        const c = await boot({ get: async () => { throw new Error('store down'); }, appDefault: 'zh-CN' });
        await c.send();
        expect(c.inbox).toMatchObject([{ title: ZH.title }]);
        expect(c.mail).toHaveLength(1);
        expect(c.warnings.some((w) => w.includes('default language') && w.includes('store down'))).toBe(true);
    });
});
