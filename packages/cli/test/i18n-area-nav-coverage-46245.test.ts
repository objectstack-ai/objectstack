// Copyright (c) 2026 ObjectStack contributors. Apache-2.0 license.
//
// objectstack#46245 — an app that splits its menu in `areas` owes a
// translation for each area's name and for every entry inside an area, keyed
// by id under `apps.<app>.navigation` like an entry of the flat menu. The
// walker read `apps[].navigation` only, so a missing one was never reported.

import { describe, it, expect } from 'vitest';
import { defineStack } from '@objectstack/spec';
import { TRANSLATION_TARGET_UNKNOWN, validateTranslationReferences } from '@objectstack/lint';

import { collectExpectedEntries, extractTranslations } from '../src/utils/i18n-bundle-extract.js';
import { computeI18nCoverage } from '../src/utils/i18n-coverage.js';

const NAV_ZH: Record<string, { label: string }> = {
  area_sales: { label: '销售' },
  grp_orders: { label: '订单' },
  nav_quotes: { label: '报价单' },
  area_stock: { label: '库存' },
  nav_items: { label: '物料' },
};

const object = (name: string, label: string) => ({
  name, label, pluralLabel: label, sharingModel: 'private',
  fields: { name: { name: 'name', type: 'text', label: 'Name', required: true } },
});

function stack(drop?: string): any {
  return defineStack({
    manifest: {
      id: 'com.example.areas', name: 'Areas App', namespace: 'arx', version: '1.0.0', type: 'app',
      engines: { protocol: '^19' },
    },
    objects: [object('arx_quote', 'Quote'), object('arx_item', 'Item')],
    apps: [{
      name: 'arx_erp',
      label: 'ERP',
      areas: [
        {
          id: 'area_sales',
          label: 'Sales',
          navigation: [{
            id: 'grp_orders',
            type: 'group',
            label: 'Orders',
            children: [{ id: 'nav_quotes', type: 'object', objectName: 'arx_quote', label: 'Quotes' }],
          }],
        },
        {
          id: 'area_stock',
          label: 'Stock',
          navigation: [{ id: 'nav_items', type: 'object', objectName: 'arx_item', label: 'Items' }],
        },
      ],
    }],
    i18n: { defaultLocale: 'en', supportedLocales: ['en', 'zh-CN'], fallbackLocale: 'en' },
    translations: [{
      'zh-CN': {
        apps: {
          arx_erp: {
            label: '企业管理',
            navigation: Object.fromEntries(Object.entries(NAV_ZH).filter(([id]) => id !== drop)),
          },
        },
      },
    }],
  } as any);
}

const missingNavigation = (config: any) =>
  computeI18nCoverage(config).issues
    .map((issue: any) => (Array.isArray(issue.path) ? issue.path.join('.') : String(issue.path ?? issue.key)))
    .filter((path: string) => path.includes('apps.arx_erp.navigation.'));

describe('i18n coverage of an app split in areas', () => {
  it('expects the name of every area and of every entry inside one', () => {
    const paths = collectExpectedEntries(stack())
      .map((entry) => entry.path.join('.'))
      .filter((path) => path.startsWith('apps.arx_erp.navigation.'));
    expect(paths.sort()).toEqual(Object.keys(NAV_ZH).map((id) => `apps.arx_erp.navigation.${id}.label`).sort());
  });

  it('reports nothing when every one is translated, and the reference rule accepts every key', () => {
    expect(missingNavigation(stack())).toEqual([]);
    expect(validateTranslationReferences(stack()).filter((f: any) => f.rule === TRANSLATION_TARGET_UNKNOWN)).toEqual([]);
  });

  it.each(['area_stock', 'nav_items', 'nav_quotes'])('reports a missing %s', (id) => {
    expect(missingNavigation(stack(id))).toEqual([expect.stringContaining(`apps.arx_erp.navigation.${id}.label`)]);
  });

  describe('an area named exactly as its app, served under the app\'s own translation where it has none', () => {
    const named = (drop?: string) => {
      const config = stack(drop);
      config.apps[0].areas[1].label = config.apps[0].label;
      return config;
    };
    const PATH = 'apps.arx_erp.navigation.area_stock.label';

    it('is an entry like any other, and is covered by the translation of the app\'s name', () => {
      expect(collectExpectedEntries(named()).find((entry) => entry.path.join('.') === PATH)?.fallbackPath?.join('.')).toBe('apps.arx_erp.label');
      expect(missingNavigation(named('area_stock'))).toEqual([]);
      const untranslated = named('area_stock');
      delete untranslated.translations[0]['zh-CN'].apps.arx_erp.label;
      expect(missingNavigation(untranslated)).toEqual([expect.stringContaining(PATH)]);
    });

    it('translated in one language, is not asked for in another that translates the app\'s name', () => {
      const config = named();
      config.i18n.supportedLocales = ['en', 'zh-CN', 'de'];
      const de = JSON.parse(JSON.stringify(config.translations[0]['zh-CN']));
      delete de.apps.arx_erp.navigation.area_stock;
      config.translations.push({ de });
      expect(missingNavigation(config)).toEqual([]);
    });

    it('`os i18n extract` keeps a translation it has, and scaffolds none over the app\'s', () => {
      const zh = (config: any) => extractTranslations(config, { locales: ['zh-CN'], defaultLocale: 'en', fill: 'todo' } as never).bundles['zh-CN'] as any;
      expect(zh(named()).apps.arx_erp.navigation.area_stock).toEqual({ label: '库存' });
      expect(zh(named('area_stock')).apps.arx_erp.navigation.area_stock).toBeUndefined();
    });
  });
});
