// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#43800] The labels inside a notification's sentence are read in the
 * languages their package allows: a package that declares no source language
 * reads the recipient's own language, then its authored label, whatever the
 * deployment falls back to. The sentence itself is the platform's and keeps
 * the deployment's fallback.
 */

import { describe, it, expect } from 'vitest';
import { createMemoryI18n } from '@objectstack/core';
import { NotificationTextRenderer } from './notification-text.js';

const OWNER = 'com.example.gongdan';
const TICKET = { name: 'gd_ticket', label: '工单', fields: { title: { type: 'text', label: '标题' } }, _packageId: OWNER };
const EN = {
    messages: { assigned: 'Assigned: {{object}} / {{field}} / {{set}} / {{position}}' },
    objects: { gd_ticket: { label: 'Ticket', fields: { title: { label: 'Title' } } } },
    permissions: { gd_agent: { label: 'Agent' } },
    positions: { gd_lead: { label: 'Team lead' } },
};

function bodyIn(locale: string, declared: string | undefined): string {
    const i18n = createMemoryI18n();
    i18n.loadTranslations('en', EN);
    i18n.loadTranslations('zh-CN', { messages: { assigned: '已分配：{{object}}／{{field}}／{{set}}／{{position}}' } });
    i18n.setDefaultLocale('en');
    i18n.setFallbackLocale('en');
    i18n.setPackageSourceLocale(OWNER, declared);
    const served = Object.assign(i18n, { getFallbackLocale: () => 'en' });
    const engine = { getSchema: () => TICKET, registry: { getItem: (_type: string, name: string) => ({ name, _packageId: OWNER }) } };
    return new NotificationTextRenderer({ getData: () => engine as never, getI18n: () => served as never }).render({
        bodyKey: 'messages.assigned',
        params: {
            object: { object: 'gd_ticket', fallback: 'gd_ticket' },
            field: { object: 'gd_ticket', field: 'title', fallback: 'title' },
            set: { permissionSet: 'gd_agent', fallback: '客服' },
            position: { position: 'gd_lead', fallback: '组长' },
        },
    } as never, { title: '', body: 'literal' }, locale).body;
}

describe('the labels in a notification follow what their package declared', () => {
    it('declares none: a Chinese recipient reads the authored labels, an English one the translation', () => {
        expect(bodyIn('zh-CN', undefined)).toBe('已分配：工单／标题／客服／组长');
        expect(bodyIn('en', undefined)).toBe('Assigned: Ticket / Title / Agent / Team lead');
    });

    it('the platform\'s sentence still falls back for a language it has no text in', () => {
        expect(bodyIn('ja', undefined)).toBe('Assigned: 工单 / 标题 / 客服 / 组长');
    });

    it('CONTROL: declares its language: the labels walk to the fallback, as before', () => {
        expect(bodyIn('ja', 'zh-CN')).toBe('Assigned: Ticket / Title / Agent / Team lead');
    });
});
