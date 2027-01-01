// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#47514] A hook's declared refusal and text, an action's label in a timeout
 * and the object of a write that is stored read in the caller's own language
 * when the project does not declare it.
 */

import { describe, it, expect } from 'vitest';
import { createMemoryI18n } from '@objectstack/core';
import { actionTimeoutMessage } from './action-timeout-message.js';
import { declaredRefusalMessage, type HookRefusalI18nSource } from './hook-refusal-catalogue.js';
import { sayWriteIsStored } from './hook-result-stored.js';
import { buildHookTextSurface } from './hook-text.js';
import { ACTION_TIMED_OUT } from './quickjs-runner.js';

const PLATFORM = 'com.objectstack.platform';
const PROJECT = 'com.example.shop';
const pack = (refusal: string, text: string, action: string, object: string, stored: string) => ({
    hooks: { guard: { refusals: { LOCKED: { message: refusal } }, texts: { note: { message: text } } } },
    globalActions: { rebuild: { label: action } },
    objects: { sys_user: { label: object } },
    errors: { record_saved_unanswered: `${stored}: {{object}}` },
});
const PACKS: Record<string, Record<string, any>> = {
    en: pack('It is locked.', 'A note', 'Rebuild', 'User', 'Stored'),
    'zh-CN': pack('已锁定。', '一条说明', '重建', '用户', '已保存'),
    'zh-Hant': pack('已鎖定。', '一則說明', '重新建立', '使用者', '已儲存'),
    de: pack('Gesperrt.', 'Ein Hinweis', 'Neu aufbauen', 'Benutzer', 'Gespeichert'),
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

async function read(declared: string[], locale: string, packageId: string, sourceLocale?: string) {
    const service = deployment(declared);
    service.setPackageSourceLocale(PROJECT, sourceLocale);
    const i18n = Object.assign(() => service, { packageId }) as unknown as HookRefusalI18nSource;
    const text = buildHookTextSurface(
        { name: 'guard', texts: { note: { message: 'A note', locale: 'caller' } } } as never, { session: { locale } }, { i18n },
    );
    const timeout = actionTimeoutMessage(ACTION_TIMED_OUT, { name: 'rebuild', label: 'Rebuild' }, { locale }, i18n);
    const stored = new Error('x') as Error & { userMessage?: string };
    sayWriteIsStored(stored, { event: 'afterInsert', object: 'sys_user', session: { locale } } as never, {
        ql: { getSchema: () => ({ name: 'sys_user', label: 'User', _packageId: packageId }) }, i18n,
    });
    return {
        refusal: declaredRefusalMessage('guard', 'LOCKED', { message: 'It is locked.' } as never, locale, i18n),
        text: await text('note'),
        timeout,
        stored: stored.userMessage,
    };
}

describe('[#47514] a hook and an action in a language the project does not declare', () => {
    it.each([
        ['A, German', ['en'], 'de', 'de'],
        ['B, Traditional Chinese', ['en', 'zh-Hans'], 'zh-Hant', 'zh-Hant'],
        ['CONTROL, Simplified Chinese', ['en', 'zh-Hans'], 'zh-Hans', 'zh-CN'],
    ])('case %s: the refusal, the text, the action and the stored object', async (_case, declared, locale, held) => {
        const said = await read(declared, locale, PLATFORM);
        expect(said.refusal).toBe(PACKS[held].hooks.guard.refusals.LOCKED.message);
        expect(said.text).toBe(PACKS[held].hooks.guard.texts.note.message);
        expect(said.timeout).toContain(PACKS[held].globalActions.rebuild.label);
        expect(said.stored).toBe(PACKS[held].errors.record_saved_unanswered.replace('{{object}}', PACKS[held].objects.sys_user.label));
    });

    it('CONTROL: a package that declares `i18n` keeps the related language the project declares', async () => {
        const said = await read(['en', 'zh-Hans'], 'zh-Hant', PROJECT, 'en');
        expect([said.refusal, said.text]).toEqual(['已锁定。', '一条说明']);
        expect(said.timeout).toContain('重建');
        expect(said.stored).toContain('用户');
    });
});
