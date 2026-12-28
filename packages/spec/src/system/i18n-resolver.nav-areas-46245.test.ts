// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Pin: `translateApp` localizes an app that splits its menu in `areas` as it
 * localizes one that declares `navigation` (objectstack#46245). An area's own
 * label and every entry inside it, at any depth, read
 * `apps.<app>.navigation.<id>`, the one map `translation-target-unknown`
 * accepts both ids in, and a `.custom` package's own text is kept in either
 * place.
 */

import { describe, it, expect } from 'vitest';
import { translateApp, type AppLike } from './i18n-resolver';
import { TranslationBundleSchema, type TranslationBundle } from './translation.zod';
import { AppSchema } from '../ui/app.zod';

const entries = () => [
  {
    id: 'grp_orders',
    type: 'group',
    label: 'Orders',
    children: [{ id: 'nav_quotes', type: 'object', objectName: 'quote', label: 'Quotes', keywords: ['offer'] }],
  },
  { id: 'nav_returns', type: 'object', objectName: 'return', label: 'Returns' },
];

const flat = { name: 'erp', label: 'ERP', navigation: entries() };
const split: AppLike & { areas: any[] } = {
  name: 'erp',
  label: 'ERP',
  areas: [
    { id: 'area_sales', label: 'Sales', icon: 'cart', navigation: entries() },
    { id: 'area_stock', label: 'Stock', navigation: [{ id: 'nav_items', type: 'object', objectName: 'item', label: 'Items' }] },
  ],
};

const bundle: TranslationBundle = {
  'zh-CN': {
    apps: {
      erp: {
        label: '企业管理',
        navigation: {
          area_sales: { label: '销售' },
          grp_orders: { label: '订单' },
          nav_quotes: { label: '报价单', keywords: ['报价'] },
          nav_returns: { label: '退货单' },
        },
      },
    },
  },
};

const zh = { locale: 'zh-CN' };

describe('translateApp localizes areas and the entries inside them', () => {
  it('the fixtures are authorable: the apps and the bundle parse', () => {
    expect(AppSchema.safeParse(flat).success).toBe(true);
    expect(AppSchema.safeParse(split).success).toBe(true);
    expect(TranslationBundleSchema.safeParse(bundle).success).toBe(true);
  });

  it('serves the entries of an area exactly as the same entries of `navigation`', () => {
    const inArea = translateApp(split, bundle, zh).areas[0].navigation;
    expect(inArea).toEqual(translateApp(flat, bundle, zh).navigation);
    expect(inArea[0].label).toBe('订单');
    expect(inArea[0].children[0].label).toBe('报价单');
    expect(inArea[0].children[0].keywords).toEqual(['offer', '报价']);
  });

  it("translates an area's own label by its id, and leaves an untranslated area as authored", () => {
    const { areas } = translateApp(split, bundle, zh);
    expect(areas[0]).toMatchObject({ id: 'area_sales', label: '销售', icon: 'cart' });
    expect(areas[1]).toEqual(split.areas[1]);
  });

  it("keeps a `.custom` package's own text, and translates the text it left alone", () => {
    const edited = structuredClone(split);
    edited.areas[0].label = 'Deals';
    edited.areas[0].navigation[1].label = 'Send backs';
    const { areas } = translateApp(edited, bundle, { ...zh, packagedBase: split });
    expect(areas[0].label).toBe('Deals');
    expect(areas[0].navigation[1].label).toBe('Send backs');
    expect(areas[0].navigation[0].label).toBe('订单');
  });

  it("serves an area named as the app under the app's own translation, until it has one of its own", () => {
    const first = { ...split, areas: [{ ...split.areas[1], label: 'ERP' }, split.areas[0]] };
    expect(translateApp(first, bundle, zh).areas.map((area: { label: string }) => area.label)).toEqual(['企业管理', '销售']);
    const own = { ...first, areas: [{ ...first.areas[0], id: 'area_sales' }] };
    expect(translateApp(own, bundle, zh).areas[0].label).toBe('销售');
    expect(translateApp(first, bundle, { locale: 'fr' }).areas[0].label).toBe('ERP');
  });

  it("an area named as the app takes the app's name in the reader's language before its own in the fallback one", () => {
    const first = { ...split, areas: [{ ...split.areas[0], label: 'ERP' }] };
    // As `os i18n extract` writes the source language: a copy of the authored text.
    const both = {
      ...bundle,
      en: { apps: { erp: { label: 'ERP', navigation: { area_sales: { label: 'ERP' } } } } },
      'zh-CN': { apps: { erp: { label: '企业管理', navigation: {} } } },
    } as typeof bundle;
    expect(translateApp(first, both, { locale: 'zh-CN', fallbackChain: ['en'] }).areas[0].label).toBe('企业管理');
  });

  it('changes neither the input nor the shape of an app without areas', () => {
    const before = structuredClone(split);
    translateApp(split, bundle, zh);
    expect(split).toEqual(before);
    expect(translateApp(flat, bundle, zh)).not.toHaveProperty('areas');
  });
});
