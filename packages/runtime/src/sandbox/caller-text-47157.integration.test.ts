// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#47157] A declared text marked `locale: 'caller'` is a sentence that is
 * only shown, to the person who asked, and is answered in that person's
 * language, the one a declared refusal is worded in. An entry without the mark
 * stays in the organization's language, whoever asks (#34374).
 *
 * Every face `ctx.text` is served on: a hook's sandboxed body, a hook's
 * in-process handler and an action's body, over the real QuickJS runner and
 * the real in-memory `i18n` service.
 */

import { describe, it, expect } from 'vitest';
import { createMemoryI18n } from '@objectstack/core';
import { actionBodyRunnerFactory, hookBodyRunnerFactory, withInProcessHookTitle } from './body-runner.js';
import { hookRefusalI18nReader } from './hook-refusal-catalogue.js';
import { QuickJSScriptRunner } from './quickjs-runner.js';

const NAME = 'demo_look';
const OBJECT = 'demo_order';
const PARAMS = { amount: '60.00' };
const DECLARED = '60.00 overdue.';
const sentence = (message: string) => ({ shown: { message }, stored: { message } });
const bundle = (message: string) => ({
  hooks: { [NAME]: { texts: sentence(message) } },
  objects: { [OBJECT]: { _actions: { [NAME]: { texts: sentence(message) } } } },
});
const TEXTS = {
  shown: { message: '{{ amount }} overdue.', params: ['amount'], locale: 'caller' },
  stored: { message: '{{ amount }} overdue.', params: ['amount'] },
};
const ZH = '逾期 60.00。';
const JA = '延滞 60.00。';
/** Both texts, or the marked one alone. */
const ASK = "const a = { amount: '60.00' }; const said = { shown: await ctx.text('shown', a), stored: await ctx.text('stored', a) };";
const ASK_SHOWN = "const said = { shown: await ctx.text('shown', { amount: '60.00' }) };";

interface Said { shown: string; stored?: string }

/** `fallback`: the app's `i18n.fallbackLocale`. */
function services(organization: string | (() => never), fallback?: string) {
  const reads: unknown[] = [];
  const i18n = createMemoryI18n();
  i18n.setDefaultLocale('en-US');
  if (fallback) {
    i18n.setFallbackLocale?.(fallback);
    // The app declares its `i18n`: only such an app's texts are read past the reader's own language.
    i18n.setPackageSourceLocale?.('probe', 'en-US');
  }
  i18n.loadTranslations('zh-CN', bundle('逾期 {{ amount }}。'));
  i18n.loadTranslations('ja-JP', bundle('延滞 {{ amount }}。'));
  const settings = {
    async get(_namespace: string, key: string, ctx?: unknown) {
      if (key !== 'locale') return undefined;
      reads.push(ctx);
      return typeof organization === 'function' ? organization() : { value: organization, source: 'organization' };
    },
  };
  const getService = (name: string): unknown => {
    if (name === 'i18n') return i18n;
    if (name === 'settings') return settings;
    throw new Error(`service '${name}' not registered`);
  };
  return { reads, options: { ql: undefined, appId: 'probe', i18n: hookRefusalI18nReader({ getService: getService as never }, 'probe'), getService } };
}

/** Ask on one face, as a caller of `org_a` in `locale` (absent: a run nobody asked for). */
type Ask = (organization: string | (() => never), locale: string | undefined, onlyShown?: boolean, fallback?: string) => Promise<{ said: Said; reads: unknown[] }>;

// Zone and currency named, as a signed-in request names them, so `reads` counts the language alone.
const executionContext = (locale: string | undefined) => ({
  userId: 'u_probe', tenantId: 'org_a', timezone: 'UTC', currency: 'CNY', ...(locale ? { locale } : {}),
});
const hookContext = (locale: string | undefined) => ({
  object: OBJECT, event: 'afterFind', input: {}, result: {} as Record<string, unknown>,
  session: { userId: 'u_probe', organizationId: 'org_a', ...(locale ? { locale } : {}) },
  api: { object: () => ({}), executionContext: executionContext(locale) },
});
const hook = { name: NAME, object: OBJECT, events: ['afterFind'], texts: TEXTS };

const FACES: Record<string, Ask> = {
  'an afterFind hook body': async (organization, locale, onlyShown, fallback) => {
    const { reads, options } = services(organization, fallback);
    const ctx = hookContext(locale);
    const run = hookBodyRunnerFactory(new QuickJSScriptRunner(), options as never)({
      ...hook, body: { language: 'js', source: `${onlyShown ? ASK_SHOWN : ASK} ctx.result.said = said;`, capabilities: [] },
    } as never)!;
    await run(ctx);
    return { said: ctx.result.said as Said, reads };
  },
  'an in-process handler': async (organization, locale, onlyShown, fallback) => {
    const { reads, options } = services(organization, fallback);
    const ctx = hookContext(locale);
    await withInProcessHookTitle(async (c) => {
      c.result.said = { shown: await c.text('shown', PARAMS), ...(onlyShown ? {} : { stored: await c.text('stored', PARAMS) }) };
    }, undefined, hook as never, options)(ctx);
    return { said: ctx.result.said as Said, reads };
  },
  'an action body': async (organization, locale, onlyShown, fallback) => {
    const { reads, options } = services(organization, fallback);
    const run = actionBodyRunnerFactory(new QuickJSScriptRunner(), options as never)({
      name: NAME, type: 'script', objectName: OBJECT, object: OBJECT, texts: TEXTS,
      body: { language: 'js', source: `${onlyShown ? ASK_SHOWN : ASK} return said;`, capabilities: [] },
    })!;
    return { said: await run({ params: {}, executionContext: executionContext(locale) }) as Said, reads };
  },
};

describe.each(Object.entries(FACES))('#47157 — a text marked for the caller, %s', (_face, ask) => {
  it('is in the caller\'s language; an unmarked text beside it stays in the organization\'s', async () => {
    expect((await ask('ja-JP', 'zh-CN')).said).toEqual({ shown: ZH, stored: JA });
    // The other way round: a company in Chinese, a reader in English.
    expect((await ask('zh-CN', 'en-US')).said).toEqual({ shown: DECLARED, stored: ZH });
  });

  it('is in the organization\'s language on a run that carries no caller\'s language', async () => {
    expect((await ask('zh-CN', undefined)).said).toEqual({ shown: ZH, stored: ZH });
  });

  it('is the declared sentence when the caller\'s language has no translation, as a refusal is', async () => {
    expect((await ask('zh-CN', 'fr-FR')).said).toEqual({ shown: DECLARED, stored: ZH });
  });

  it('a caller whose language has no translation gets the app\'s fallback language before the declared message, as a refusal does', async () => {
    expect((await ask('zh-CN', 'fr-FR', false, 'ja-JP')).said).toEqual({ shown: JA, stored: ZH });
    // CONTROL: a caller whose language has one is not touched by the fallback.
    expect((await ask('ja-JP', 'zh-CN', false, 'ja-JP')).said).toEqual({ shown: ZH, stored: JA });
  });

  it('reads no Localization setting when the caller\'s language is known, so one that cannot be read does not matter', async () => {
    expect((await ask('ja-JP', 'zh-CN', true)).reads).toEqual([]);
    const unreadable = () => { throw Object.assign(new Error('settings store unavailable'), { code: 'SETTINGS_STORE_UNAVAILABLE' }); };
    expect((await ask(unreadable, 'zh-CN', true)).said).toEqual({ shown: ZH });
    // CONTROL: with no caller's language the setting is needed, and its failure is told.
    await expect(ask(unreadable, undefined, true)).rejects.toThrow(/settings store unavailable/);
  });
});
