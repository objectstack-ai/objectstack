// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#40309] The topic the Setup in-app message door sends under
 * (`org.announcement`) was registered with English fallbacks and no keys, so
 * the notification settings page showed "Message from an administrator" in
 * every language. Its name and description now render from this package's
 * bundle in each shipped language.
 */

import { describe, it, expect } from 'vitest';
import { createMemoryI18n } from '@objectstack/core';
import { MessagingService } from './messaging-service.js';
import { IN_APP_MESSAGE_TOPIC, IN_APP_MESSAGE_TOPIC_DESCRIPTOR } from './in-app-message-routes.js';
import { MessagingTranslations } from './translations/index.js';

const silent = { info() {}, warn() {}, error() {}, debug() {} } as any;

describe('the administrator message topic the registry describes', () => {
    it('renders its name and description from the bundle in each of its languages', () => {
        const service = new MessagingService({ logger: silent });
        service.registerNotificationTopics([IN_APP_MESSAGE_TOPIC_DESCRIPTOR]);
        const i18n = createMemoryI18n();
        for (const [locale, data] of Object.entries(MessagingTranslations)) i18n.loadTranslations(locale, data as Record<string, unknown>);

        const d = IN_APP_MESSAGE_TOPIC_DESCRIPTOR;
        expect(d.label.key).toBe('messages.orgAnnouncementTopicLabel');
        expect(d.description?.key).toBe('messages.orgAnnouncementTopicDescription');
        const locales = Object.keys(MessagingTranslations);
        expect(locales).toHaveLength(11);
        for (const locale of locales) {
            const [t] = service.notificationTopics.render(i18n as any, locale);
            expect(t!.topic).toBe(IN_APP_MESSAGE_TOPIC);
            if (locale === 'en') {
                expect(t!.label).toBe('Message from an administrator');
                expect(t!.description).toBe(d.description!.fallback);
            } else {
                expect(t!.label, locale).not.toBe(d.label.fallback);
                expect(t!.description, locale).not.toBe(d.description!.fallback);
            }
        }
        expect(service.notificationTopics.render(i18n as any, 'zh-CN')[0]!.label).toBe('管理员消息');
    });
});
