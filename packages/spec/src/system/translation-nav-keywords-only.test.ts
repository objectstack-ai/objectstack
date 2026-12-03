// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Pin (#39146): a translation bundle's navigation node
 * (`apps.<app>.navigation.<id>`) may carry only `keywords`. The entry then
 * keeps the label the locale chain finds next — another locale's, else its
 * source label — so a bundle can add this locale's search words without
 * pinning a label that goes stale when the source label changes. A node with
 * neither `label` nor `keywords` says nothing and stays refused, at both doors
 * that share the shape (the bundle entry and the registered translation item).
 */
import { describe, it, expect } from 'vitest';
import { translateApp } from './i18n-resolver';
import { TranslationBundleSchema, TranslationItemSchema } from './translation.zod';
import type { TranslationBundle } from './translation.zod';

const app = {
  name: 'setup_39146',
  label: 'Setup',
  navigation: [
    { id: 'nav_business_units', type: 'object', objectName: 'sys_business_unit', label: 'Business Units', keywords: ['Departments'] },
    { id: 'nav_positions', type: 'object', objectName: 'sys_position', label: 'Positions' },
  ],
};

const bundle: TranslationBundle = {
  'zh-CN': {
    apps: {
      setup_39146: {
        navigation: {
          nav_business_units: { keywords: ['部门', '组织架构'] },
          nav_positions: { keywords: ['岗位'] },
        },
      },
    },
  },
  'zh-TW': {
    apps: {
      setup_39146: {
        navigation: {
          nav_positions: { label: '職位' },
        },
      },
    },
  },
};

type Leaf = { label: string; keywords?: string[] };
const leaf = (out: typeof app, index: number) => out.navigation[index] as Leaf;

describe('a keywords-only navigation translation node (#39146)', () => {
  it('parses at the bundle door', () => {
    const result = TranslationBundleSchema.safeParse(bundle);
    expect(result.success, JSON.stringify(result.error?.issues)).toBe(true);
  });

  it('parses at the registered-item door', () => {
    const result = TranslationItemSchema.safeParse({
      name: 'setup_39146_zh',
      locale: 'zh-CN',
      apps: { setup_39146: { navigation: { nav_positions: { keywords: ['岗位'] } } } },
    });
    expect(result.success, JSON.stringify(result.error?.issues)).toBe(true);
  });

  it('serves the source label and adds the locale\'s keywords', () => {
    const out = translateApp(app, bundle, { locale: 'zh-CN' });
    expect(leaf(out, 0).label).toBe('Business Units');
    expect(leaf(out, 0).keywords).toEqual(['Departments', '部门', '组织架构']);
  });

  it('serves the next locale\'s label along the chain when one is there', () => {
    const out = translateApp(app, bundle, { locale: 'zh-CN', fallbackChain: ['zh-TW'] });
    expect(leaf(out, 1).label).toBe('職位');
    expect(leaf(out, 1).keywords).toEqual(['岗位']);
  });

  it('refuses a node with neither label nor keywords, at both doors', () => {
    const empty = { apps: { setup_39146: { navigation: { nav_positions: {} } } } };
    for (const result of [
      TranslationBundleSchema.safeParse({ 'zh-CN': empty }),
      TranslationItemSchema.safeParse({ name: 'setup_39146_zh', locale: 'zh-CN', ...empty }),
    ]) {
      expect(result.success).toBe(false);
      const issue = result.error!.issues.find((i) => i.path.join('.').endsWith('navigation.nav_positions.label'));
      expect(issue, JSON.stringify(result.error!.issues)).toBeDefined();
      expect(issue!.code).toBe('custom');
    }
  });

  it('still parses a label-only node', () => {
    const result = TranslationBundleSchema.safeParse({
      'zh-CN': { apps: { setup_39146: { navigation: { nav_positions: { label: '岗位' } } } } },
    });
    expect(result.success, JSON.stringify(result.error?.issues)).toBe(true);
  });
});
