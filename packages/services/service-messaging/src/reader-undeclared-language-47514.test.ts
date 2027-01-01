// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#47514] A notification names a platform object, field, permission set and
 * position in its recipient's own language when the project does not declare
 * it, and the preference page names a topic in it.
 */

import { describe, it, expect } from 'vitest';
import { createMemoryI18n } from '@objectstack/core';
import { NotificationTextRenderer } from './notification-text.js';
import { NotificationTopicRegistry } from './notification-topic-registry.js';

const PLATFORM = 'com.objectstack.platform';
const PROJECT = 'com.example.shop';
const pack = (words: { assigned: string; topic: string; object: string; field: string; set: string; position: string }) => ({
    messages: { assigned: words.assigned + ': {{object}} / {{field}} / {{set}} / {{position}}', topic: words.topic },
    objects: { sys_user: { label: words.object, fields: { status: { label: words.field } } } },
    permissions: { platform_set: { label: words.set } },
    positions: { platform_lead: { label: words.position } },
});
const PACKS: Record<string, Record<string, any>> = {
    en: pack({ assigned: 'Assigned', topic: 'Assignment', object: 'User', field: 'Status', set: 'Agent', position: 'Lead' }),
    'zh-CN': pack({ assigned: '已分配', topic: '分配', object: '用户', field: '状态', set: '客服', position: '组长' }),
    'zh-Hant': pack({ assigned: '已指派', topic: '指派', object: '使用者', field: '狀態', set: '客服人員', position: '組長' }),
    de: pack({ assigned: 'Zugewiesen', topic: 'Zuweisung', object: 'Benutzer', field: 'Zustand', set: 'Betreuer', position: 'Leitung' }),
};
/** A project that declares `declared` and falls back to English; the platform's packs arrive in every language, as at boot. */
function deployment(declared: string[]) {
  const i18n = createMemoryI18n();
  i18n.setDefaultLocale('en');
  i18n.setFallbackLocale('en');
  i18n.setSupportedLocales(declared);
  for (const [locale, data] of Object.entries(PACKS)) i18n.loadTranslations(locale, data);
  return Object.assign(i18n, { getFallbackLocale: () => 'en' });
}

const bodyIn = (i18n: ReturnType<typeof deployment>, locale: string, owner = PLATFORM) => {
    const engine = {
        getSchema: () => ({ name: 'sys_user', label: 'User', fields: { status: { type: 'text', label: 'Status' } }, _packageId: owner }),
        registry: { getItem: (_type: string, name: string) => ({ name, _packageId: owner }) },
    };
    return new NotificationTextRenderer({ getData: () => engine as never, getI18n: () => i18n as never }).render({
        bodyKey: 'messages.assigned',
        params: {
            object: { object: 'sys_user', fallback: 'sys_user' },
            field: { object: 'sys_user', field: 'status', fallback: 'status' },
            set: { permissionSet: 'platform_set', fallback: 'Agent' },
            position: { position: 'platform_lead', fallback: 'Lead' },
        },
    } as never, { title: '', body: 'literal' }, locale).body;
};

describe('[#47514] a notification in a language the project does not declare', () => {
    it.each([
        ['A, German', ['en'], 'de', 'Zugewiesen: Benutzer / Zustand / Betreuer / Leitung', 'Zuweisung'],
        ['B, Traditional Chinese', ['en', 'zh-Hans'], 'zh-Hant', '已指派: 使用者 / 狀態 / 客服人員 / 組長', '指派'],
        ['CONTROL, Simplified Chinese', ['en', 'zh-Hans'], 'zh-Hans', '已分配: 用户 / 状态 / 客服 / 组长', '分配'],
    ])('case %s: the sentence, the names in it and the topic', (_case, declared, locale, body, topic) => {
        expect(bodyIn(deployment(declared), locale)).toBe(body);
        const topics = new NotificationTopicRegistry();
        topics.register([{ topic: 'user.assigned', label: { key: 'messages.topic', fallback: 'Assignment' }, description: { fallback: 'x' } }]);
        expect(topics.render(deployment(declared) as never, locale)[0].label).toBe(topic);
    });

    it('CONTROL: the items of a package that declares `i18n` are named in its declared languages', () => {
        const read = (declared: string[], locale: string) => {
            const i18n = deployment(declared);
            i18n.setPackageSourceLocale(PROJECT, 'en');
            return bodyIn(i18n, locale, PROJECT);
        };
        expect(read(['en'], 'de')).toBe('Zugewiesen: User / Status / Agent / Lead');
        expect(read(['en', 'zh-Hans'], 'zh-Hant')).toBe('已指派: 用户 / 状态 / 客服 / 组长');
    });
});
