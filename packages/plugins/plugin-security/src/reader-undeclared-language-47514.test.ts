// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#47514] A security refusal and Setup's own answers name a platform object,
 * permission set and position in the reader's own language when the project
 * does not declare it.
 */

import { describe, it, expect } from 'vitest';
import { createMemoryI18n } from '@objectstack/core';
import { catalogLabelOf, labelTranslation } from './security-catalog-labels.js';
import { denialLabels, denialTranslator } from './security-plugin-authz-middleware.js';

const PLATFORM = 'com.objectstack.platform';
const PROJECT = 'com.example.shop';
const pack = (object: string, field: string, set: string, position: string, denial: string) => ({
  objects: { sys_user: { label: object, fields: { status: { label: field } } } },
  permissions: { platform_set: { label: set } },
  positions: { platform_lead: { label: position } },
  errors: { permission_denied: denial },
});
const PACKS: Record<string, Record<string, any>> = {
  en: pack('User', 'Status', 'Agent', 'Lead', 'Not allowed.'),
  'zh-CN': pack('用户', '状态', '客服', '组长', '无权操作。'),
  'zh-Hant': pack('使用者', '狀態', '客服人員', '組長', '無權操作。'),
  de: pack('Benutzer', 'Zustand', 'Betreuer', 'Leitung', 'Nicht erlaubt.'),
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

const ctxOver = (i18n: unknown, owner: string) => ({
  getService: (name: string) => (name === 'i18n' ? i18n
    : name === 'objectql' ? { registry: { getItem: (_t: string, n: string) => ({ name: n, _packageId: owner }), getObject: (n: string) => ({ name: n, _packageId: owner }), getPackagedObjectBase: () => undefined } }
      : undefined),
}) as never;
const USER = { name: 'sys_user', label: 'User', fields: { status: { label: 'Status' } } };

const read = (i18n: ReturnType<typeof deployment>, locale: string, packageId: string) => {
  const doc: any = denialLabels(ctxOver(i18n, packageId), USER, locale);
  const translation = labelTranslation(i18n as never, locale);
  return [
    doc.label, doc.fields.status.label,
    catalogLabelOf(translation, 'permission', { name: 'platform_set', label: 'Agent', packageId }),
    catalogLabelOf(translation, 'position', { name: 'platform_lead', label: 'Lead', packageId }),
    denialTranslator(ctxOver(i18n, packageId))!('errors.permission_denied', locale),
  ];
};

describe('[#47514] a security answer in a language the project does not declare', () => {
  it.each([
    ['A, German', ['en'], 'de', ['Benutzer', 'Zustand', 'Betreuer', 'Leitung', 'Nicht erlaubt.']],
    ['B, Traditional Chinese', ['en', 'zh-Hans'], 'zh-Hant', ['使用者', '狀態', '客服人員', '組長', '無權操作。']],
    ['CONTROL, Simplified Chinese', ['en', 'zh-Hans'], 'zh-Hans', ['用户', '状态', '客服', '组长', '无权操作。']],
  ])('case %s: the object, the field, the permission set, the position and the sentence', (_case, declared, locale, said) => {
    expect(read(deployment(declared), locale, PLATFORM)).toEqual(said);
  });

  it('a refusal the project worded in Simplified alone reaches a Traditional reader, not the English fallback', () => {
    const i18n = deployment(['en', 'zh-Hans']);
    i18n.loadTranslations('en', { errors: { own_wording: 'Ask the finance team.' } });
    i18n.loadTranslations('zh-CN', { errors: { own_wording: '请联系财务。' } });
    expect(denialTranslator(ctxOver(i18n, PLATFORM))!('errors.own_wording', 'zh-Hant')).toBe('请联系财务。');
  });

  it('CONTROL: the items of a package that declares `i18n` are named in its declared languages', () => {
    const declaring = (declared: string[]) => {
      const i18n = deployment(declared);
      i18n.setPackageSourceLocale(PROJECT, 'en');
      return i18n;
    };
    expect(read(declaring(['en']), 'de', PROJECT).slice(0, 4)).toEqual(['User', 'Status', 'Agent', 'Lead']);
    expect(read(declaring(['en', 'zh-Hans']), 'zh-Hant', PROJECT).slice(0, 4)).toEqual(['用户', '状态', '客服', '组长']);
  });
});
