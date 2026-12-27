// Copyright (c) 2026 ObjectStack contributors. Apache-2.0 license.
//
// objectstack#46245 — an app that splits its menu in `areas` owes a
// translation for each area's name and for every entry inside an area, keyed
// by id under `apps.<app>.navigation` like an entry of the flat menu. The
// walker read `apps[].navigation` only, so a missing one was never reported.

import { describe, it, expect } from 'vitest';
import { defineStack } from '@objectstack/spec';
import { TRANSLATION_TARGET_UNKNOWN, validateTranslationReferences } from '@objectstack/lint';

import { collectExpectedEntries } from '../src/utils/i18n-bundle-extract.js';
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

  it('expects none for an area named exactly as its app, which is served under the app\'s own, but keeps one it has', () => {
    const named = (drop?: string) => {
      const config = stack(drop);
      config.apps[0].areas[1].label = config.apps[0].label;
      return config;
    };
    expect(missingNavigation(named('area_stock'))).toEqual([]);
    const paths = (config: any) => collectExpectedEntries(config).map((entry) => entry.path.join('.'));
    expect(paths(named('area_stock'))).not.toContain('apps.arx_erp.navigation.area_stock.label');
    expect(paths(named('area_stock'))).toContain('apps.arx_erp.navigation.nav_items.label');
    expect(paths(named())).toContain('apps.arx_erp.navigation.area_stock.label');
  });
});
