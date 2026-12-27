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
  objectTranslateOptions,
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
  it('reads the deployment\'s chain; written in the deployment\'s language, its options are the deployment\'s own', () => {
    expect(itemTranslateOptions(service(), 'fr', DECLARED)).toEqual(deploymentTranslateOptions(service(), 'fr'));
    expect(itemTranslateOptions(service(), 'fr', DECLARED)).toEqual({ locale: 'fr', fallbackChain: ['en'], defaultLocale: 'en' });
  });

  it('the deployment\'s authored language is the declared `sourceLocale` before `defaultLocale`', () => {
    const i18n = service({ getSourceLocale: () => 'zh-CN' });
    expect(deploymentTranslateOptions(i18n, 'fr')).toMatchObject({ fallbackChain: ['en'], defaultLocale: 'zh-CN' });
  });
});

describe('[#44225] a package written in another language than the deployment\'s', () => {
  const JAPANESE = 'com.example.chumon';
  const CHINESE_DEPLOYMENT = {
    getDefaultLocale: () => 'zh-CN', getSourceLocale: () => 'zh-CN',
    getPackageSourceLocale: (id: string) => ({ [JAPANESE]: 'ja', [DECLARED]: 'zh-CN' })[id],
  };
  const order = { name: 'gd_ticket', label: '注文', fields: {}, _packageId: JAPANESE };
  const KEY = 'flows.gd_close.label';
  const read = (locale: string, over: object = {}, bundles = BUNDLES) => {
    const i18n = service({ ...CHINESE_DEPLOYMENT, getTranslations: (code: string) => (bundles as any)[code] ?? {}, ...over });
    return [
      translateObject(order as any, bundles, itemTranslateOptions(i18n, locale, JAPANESE)).label,
      readItemTranslation(i18n, KEY, locale, JAPANESE),
    ];
  };

  it.each(['zh-CN', 'zh-TW', 'fr'])('a %s reader reads the English translation, not the Japanese text', (locale) => {
    expect(read(locale)).toEqual(['Ticket', 'Close ticket']);
  });

  it.each(['ja', 'ja-JP'])('a %s reader reads the text as the package wrote it, not the English translation', (locale) => {
    expect(read(locale)).toEqual(['注文', undefined]);
  });

  it('a reader whose own language the package translates reads that translation', () => {
    const own = { ...BUNDLES, 'zh-CN': { objects: { gd_ticket: { label: '订单' } }, flows: { gd_close: { label: '关闭订单' } } } } as unknown as TranslationBundle;
    const t = (key: string, code: string) => key.split('.').reduce<any>((node, part) => node?.[part], (own as any)[code]) ?? key;
    expect(read('zh-CN', { t }, own)).toEqual(['订单', '关闭订单']);
  });

  it('a package written in the deployment\'s language, one that declares nothing, and a provider that cannot tell are unchanged', () => {
    const i18n = service(CHINESE_DEPLOYMENT);
    expect(itemTranslateOptions(i18n, 'zh-TW', DECLARED)).toEqual(deploymentTranslateOptions(i18n, 'zh-TW'));
    expect(itemTranslateOptions(i18n, 'zh-TW', 'com.example.silent')).toEqual({ locale: 'zh-TW' });
    const untold = service({ ...CHINESE_DEPLOYMENT, getPackageSourceLocale: undefined });
    expect(itemTranslateOptions(untold, 'zh-TW', JAPANESE)).toEqual(deploymentTranslateOptions(untold, 'zh-TW'));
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

describe('[#45687] objectTranslateOptions: the packaged base comes with the options', () => {
  const PACKAGED = { name: 'crm_deal', label: 'Deal', fields: { amount: { label: 'Amount' }, owner: { label: 'Owner' } }, _packageId: DECLARED };
  const SERVED = { ...PACKAGED, fields: { amount: { label: 'Order value' }, owner: { label: 'Owner' } } };
  const ZH = { 'zh-CN': { objects: { crm_deal: { label: '商机', fields: { amount: { label: '金额' }, owner: { label: '负责人' } } } } } } as unknown as TranslationBundle;
  const registry = {
    getPackagedObjectBase: (name: string) => (name === 'crm_deal' ? PACKAGED : undefined),
    getItem: (type: string, name: string) => (type === 'object' && name === 'crm_deal' ? SERVED : undefined),
  };

  it('a renamed field keeps the customer\'s name, and an untouched one reads its translation', () => {
    const out = translateObject(SERVED as any, ZH, objectTranslateOptions(service(), 'zh-CN', registry, 'crm_deal', SERVED)) as any;
    expect([out.label, out.fields.amount.label, out.fields.owner.label]).toEqual(['商机', 'Order value', '负责人']);
  });

  it('adds only the packaged base to the options by the owner, which it asks of the registry when no served object is handed in', () => {
    for (const served of [SERVED, undefined]) {
      expect(objectTranslateOptions(service(), 'zh-CN', registry, 'crm_deal', served))
        .toEqual({ ...itemTranslateOptions(service(), 'zh-CN', DECLARED), packagedBase: PACKAGED });
    }
    // A registry without the base still names the owner.
    expect(objectTranslateOptions(service(), 'zh-CN', { getItem: registry.getItem }, 'crm_deal'))
      .toEqual(itemTranslateOptions(service(), 'zh-CN', DECLARED));
  });

  it('a field another installed package renamed reads that package\'s own translation, whatever the merged catalog holds', () => {
    const EXTENDER = 'com.example.sales';
    const patched = { ...PACKAGED, fields: { ...PACKAGED.fields, amount: { label: 'Deal value' } } };
    const amount = (data: object) => ({ objects: { crm_deal: { fields: { amount: data } } } });
    const withPatch = (translations: unknown) => ({
      ...registry,
      getPackagedFieldPatchBases: () => [{ packageId: EXTENDER, base: patched }],
      getPackage: (id: string) => (id === EXTENDER ? { manifest: { translations } } : undefined),
    });
    const labelOf = (served: object, source: object) => {
      const out = translateObject(served as any, ZH, objectTranslateOptions(service(), 'zh-CN', source, 'crm_deal', served)) as any;
      return out.fields.amount.label;
    };
    // Two bundles of one package are one catalog, the later over the earlier.
    const shipped = withPatch([{ 'zh-CN': amount({ label: '旧', help: '含税' }) }, { 'zh-CN': amount({ label: '成交额' }) }]);
    expect(labelOf(patched, shipped)).toBe('成交额');
    expect(objectTranslateOptions(service(), 'zh-CN', shipped, 'crm_deal', patched).patchBundles)
      .toEqual([{ patchedBase: patched, bundle: { 'zh-CN': amount({ label: '成交额', help: '含税' }) } }]);
    // It ships no translation: its text as written. The customer renamed over it: theirs.
    expect(labelOf(patched, withPatch(undefined))).toBe('Deal value');
    expect(labelOf(SERVED, shipped)).toBe('Order value');
  });

  it.each([
    ['no registry', undefined],
    ['a registry without the read', {}],
    ['a read that throws', { getPackagedObjectBase: () => { throw new Error('down'); } }],
    ['an object no package ships', { getPackagedObjectBase: () => undefined }],
  ])('%s: the options alone, so the catalog applies', (_label, source) => {
    expect(objectTranslateOptions(service(), 'zh-CN', source, 'crm_deal', SERVED)).toEqual(itemTranslateOptions(service(), 'zh-CN', DECLARED));
  });
});
