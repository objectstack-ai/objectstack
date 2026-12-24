// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#43800] The one rule for which languages an item's text is looked up in, by
 * the package that owns the item. The readers are pinned where they live; the
 * rule, and what each kind of provider makes of it, is pinned here.
 */

import { describe, it, expect } from 'vitest';
import {
  deploymentTranslateOptions,
  itemOwnerPackageId,
  itemTranslateOptions,
  readItemTranslation,
  readsOwnLanguageOnly,
  registeredItemOwnerPackageId,
} from './item-translate-options';
import { translateObject } from './i18n-resolver';
import type { TranslationBundle } from './translation.zod';

const CHINESE_APP = 'com.example.gongdan';
const DECLARED = 'com.example.hotcrm';

const BUNDLES: TranslationBundle = {
  en: { objects: { gd_ticket: { label: 'Ticket' }, crm_deal: { label: 'Deal' } }, flows: { gd_close: { label: 'Close ticket' } } },
  'zh-CN': { objects: { crm_account: { label: '客户' } } },
} as unknown as TranslationBundle;

/** A deployment whose fallback is `en`, holding one package that declares `i18n` and one that does not. */
function service(over: Record<string, unknown> = {}) {
  const at = (locale: string, key: string): unknown =>
    key.split('.').reduce<any>((node, part) => node?.[part], (BUNDLES as Record<string, unknown>)[locale]);
  return {
    t: (key: string, locale: string) => at(locale, key) ?? at('en', key) ?? key,
    getTranslations: (locale: string) => (BUNDLES as Record<string, unknown>)[locale] ?? {},
    getFallbackLocale: () => 'en',
    getDefaultLocale: () => 'en',
    getSourceLocale: () => undefined,
    getPackageSourceLocale: (id: string) => (id === DECLARED ? 'en' : undefined),
    ...over,
  };
}

const ticket = { name: 'gd_ticket', label: '工单', fields: {}, _packageId: CHINESE_APP };
const labelFor = (locale: string, i18n: object = service()) =>
  translateObject(ticket as any, BUNDLES, itemTranslateOptions(i18n, locale, itemOwnerPackageId(ticket))).label;

describe('a package that declares no source language', () => {
  it.each(['zh-CN', 'zh-TW', 'ja'])('a %s reader reads the authored text, not the English translation', (locale) => {
    expect(labelFor(locale)).toBe('工单');
  });

  it('a reader whose own language is translated reads the translation', () => {
    expect(labelFor('en')).toBe('Ticket');
  });

  it('the options name no chain and no authored language', () => {
    expect(itemTranslateOptions(service(), 'zh-CN', CHINESE_APP)).toEqual({ locale: 'zh-CN' });
  });

  it('what another app or the deployment declares does not count for it', () => {
    const i18n = service({ getSourceLocale: () => 'en', getDefaultLocale: () => 'fr' });
    expect(readsOwnLanguageOnly(i18n, CHINESE_APP)).toBe(true);
    expect(labelFor('ja', i18n)).toBe('工单');
  });

  it.each([undefined, null, ''])('an item no package owns (%j) reads the same way', (owner) => {
    expect(itemTranslateOptions(service(), 'ja', owner)).toEqual({ locale: 'ja' });
  });
});

describe('a package that declares its source language', () => {
  it('reads the deployment\'s chain and authored language, unchanged', () => {
    expect(itemTranslateOptions(service(), 'fr', DECLARED)).toEqual(deploymentTranslateOptions(service(), 'fr'));
    expect(itemTranslateOptions(service(), 'fr', DECLARED)).toEqual({ locale: 'fr', fallbackChain: ['en'], defaultLocale: 'en' });
  });

  it('the authored language is the declared `sourceLocale` before `defaultLocale`', () => {
    const i18n = service({ getSourceLocale: () => 'zh-CN' });
    expect(itemTranslateOptions(i18n, 'fr', DECLARED)).toMatchObject({ fallbackChain: ['en'], defaultLocale: 'zh-CN' });
  });
});

describe('a provider that cannot say what a package declared', () => {
  it('reads every item by the deployment\'s chain, as before', () => {
    const i18n = service({ getPackageSourceLocale: undefined });
    expect(readsOwnLanguageOnly(i18n, CHINESE_APP)).toBe(false);
    expect(itemTranslateOptions(i18n, 'ja', CHINESE_APP)).toEqual({ locale: 'ja', fallbackChain: ['en'], defaultLocale: 'en' });
  });

  it('no provider at all answers the requested locale alone', () => {
    expect(itemTranslateOptions(undefined, 'ja', CHINESE_APP)).toEqual({ locale: 'ja' });
  });
});

describe('readItemTranslation: one key instead of a document', () => {
  const KEY = 'flows.gd_close.label';

  it('undeclared: the requested language\'s own bundle, and nothing else', () => {
    expect(readItemTranslation(service(), KEY, 'zh-CN', CHINESE_APP)).toBeUndefined();
    expect(readItemTranslation(service(), KEY, 'en', CHINESE_APP)).toBe('Close ticket');
  });

  it('declared: `t()`, whose second language is the deployment\'s fallback', () => {
    expect(readItemTranslation(service(), KEY, 'zh-CN', DECLARED)).toBe('Close ticket');
  });

  it.each(['zh-CN', 'zh-TW'])('declared as Chinese: a %s reader is given no English, so the authored sentence stands (#43803)', (locale) => {
    const i18n = service({ getSourceLocale: () => 'zh-CN', getPackageSourceLocale: () => 'zh-CN' });
    expect(readItemTranslation(i18n, KEY, locale, DECLARED)).toBeUndefined();
    expect(readItemTranslation(i18n, KEY, 'fr', DECLARED)).toBe('Close ticket');
  });

  it('declared as Chinese: a zh-TW reader gets their own bundle, then the Simplified fallback bundle (#43803)', () => {
    const held: Record<string, unknown> = {
      'zh-TW': { flows: { gd_close: { label: '關閉工單' } } },
      'zh-CN': { flows: { gd_close: { label: '关闭工单' }, gd_open: { label: '打开工单' } } },
    };
    const i18n = service({
      getFallbackLocale: () => 'zh-CN', getSourceLocale: () => 'zh-CN', getPackageSourceLocale: () => 'zh-CN',
      getTranslations: (locale: string) => held[locale] ?? {},
    });
    expect(readItemTranslation(i18n, KEY, 'zh-TW', DECLARED)).toBe('關閉工單');
    expect(readItemTranslation(i18n, 'flows.gd_open.label', 'zh-TW', DECLARED)).toBe('打开工单');
  });

  it('answers nothing for a miss, a branch and a key that names an inherited member', () => {
    expect(readItemTranslation(service(), 'flows.gd_none.label', 'en', DECLARED)).toBeUndefined();
    expect(readItemTranslation(service(), 'flows.gd_close', 'en', CHINESE_APP)).toBeUndefined();
    expect(readItemTranslation(service(), 'flows.constructor.name', 'en', CHINESE_APP)).toBeUndefined();
  });
});

describe('the owner of an item', () => {
  it('is the first document that carries one: the packaged base before the served copy', () => {
    expect(itemOwnerPackageId({ _packageId: DECLARED }, { _packageId: CHINESE_APP })).toBe(DECLARED);
    expect(itemOwnerPackageId(undefined, { _packageId: CHINESE_APP })).toBe(CHINESE_APP);
    expect(itemOwnerPackageId(null, {}, { _packageId: '' })).toBeUndefined();
  });

  it('is asked of the registry by name, and a registry that is absent or throws knows none', () => {
    const registry = { getItem: (type: string, name: string) => (type === 'object' && name === 'gd_ticket' ? ticket : undefined) };
    expect(registeredItemOwnerPackageId(registry, 'object', 'gd_ticket')).toBe(CHINESE_APP);
    expect(registeredItemOwnerPackageId(registry, 'object', 'other')).toBeUndefined();
    expect(registeredItemOwnerPackageId(undefined, 'object', 'gd_ticket')).toBeUndefined();
    expect(registeredItemOwnerPackageId({ getItem: () => { throw new Error('closed'); } }, 'object', 'x')).toBeUndefined();
  });
});
