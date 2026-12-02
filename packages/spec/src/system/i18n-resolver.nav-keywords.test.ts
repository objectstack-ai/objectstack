// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Pin: `translateApp` serves a navigation entry's search aliases for the
 * reader's locale under the add rule (#39055, seat ruling 7347779833 (a),
 * after ADR-0149 D1): the entry's own source-language `keywords` PLUS the
 * locale's bundle `apps.<app>.navigation.<id>.keywords`, never one in place
 * of the other. The command palette reads the merged list off the served app
 * and resolves no bundle itself.
 */
import { describe, it, expect } from 'vitest';
import { translateApp } from './i18n-resolver';
import type { TranslationBundle } from './translation.zod';

const app = {
  name: 'setup_39055',
  label: 'Setup',
  navigation: [
    {
      id: 'group_people_org',
      type: 'group',
      label: 'People & Organization',
      children: [
        { id: 'nav_position_members', type: 'object', objectName: 'sys_position_member', label: 'Position Members', keywords: ['Position Holders'] },
        { id: 'nav_business_units', type: 'object', objectName: 'sys_business_unit', label: 'Business Units' },
      ],
    },
  ],
};

const bundle: TranslationBundle = {
  'zh-CN': {
    apps: {
      setup_39055: {
        navigation: {
          group_people_org: { label: '人员与组织' },
          nav_position_members: { label: '岗位成员', keywords: ['岗位持有人', 'Position Holders'] },
          nav_business_units: { label: '业务单元', keywords: ['部门', '组织架构'] },
        },
      },
    },
  },
  en: {
    apps: {
      setup_39055: {
        navigation: {
          nav_position_members: { label: 'Position Members' },
        },
      },
    },
  },
};

const leaf = (out: typeof app, index: number) => out.navigation[0].children[index] as { label: string; keywords?: string[] };

describe('translateApp — a nav entry\'s keywords follow the locale under the add rule (#39055)', () => {
  it('zh-CN: the locale\'s words are added after the source words, each once', () => {
    const out = translateApp(app, bundle, { locale: 'zh-CN' });
    expect(leaf(out, 0).label).toBe('岗位成员');
    expect(leaf(out, 0).keywords).toEqual(['Position Holders', '岗位持有人']);
  });

  it('zh-CN: an entry with no source words gets the locale\'s words', () => {
    const out = translateApp(app, bundle, { locale: 'zh-CN' });
    expect(leaf(out, 1).keywords).toEqual(['部门', '组织架构']);
  });

  it('en: a zh-only word is not served; the source words stay as authored', () => {
    const out = translateApp(app, bundle, { locale: 'en' });
    expect(leaf(out, 0).keywords).toEqual(['Position Holders']);
    expect(leaf(out, 1).keywords).toBeUndefined();
  });

  it('the first locale along the chain that lists words is the one added', () => {
    const out = translateApp(app, bundle, { locale: 'fr', fallbackChain: ['zh-CN'] });
    expect(leaf(out, 1).keywords).toEqual(['部门', '组织架构']);
  });

  it('a group node takes keywords the same way', () => {
    const withGroupWords: TranslationBundle = {
      'zh-CN': { apps: { setup_39055: { navigation: { group_people_org: { label: '人员与组织', keywords: ['组织'] } } } } },
    };
    const out = translateApp(app, withGroupWords, { locale: 'zh-CN' });
    expect((out.navigation[0] as { keywords?: string[] }).keywords).toEqual(['组织']);
  });

  it('does not mutate the input app', () => {
    const snapshot = JSON.parse(JSON.stringify(app));
    translateApp(app, bundle, { locale: 'zh-CN' });
    expect(app).toEqual(snapshot);
  });
});
