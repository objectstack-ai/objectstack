// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#47514] An activity line names a platform object, field and option in the
 * reader's own language when the project does not declare it, in a sentence of
 * the same language.
 */

import { describe, it, expect } from 'vitest';
import { createMemoryI18n } from '@objectstack/core';
import { composeActivitySummary, readerSummaryLocale, type ActivitySummaryMessage } from './activity-summary-message.js';
import { AuditTranslations } from './translations/index.js';

const PLATFORM = 'com.objectstack.platform';
const PROJECT = 'com.example.shop';
const pack = (object: string, field: string, option: string) => ({
  objects: { sys_user: { label: object, fields: { status: { label: field, options: { active: option } } } } },
});
const LABELS: Record<string, Record<string, any>> = {
  en: pack('User', 'Status', 'Active'),
  'zh-CN': pack('用户', '状态', '有效'),
  'zh-Hant': pack('使用者', '狀態', '有效中'),
  de: pack('Benutzer', 'Zustand', 'Aktiv'),
};
const PACKS = Object.fromEntries(Object.entries(AuditTranslations).map(([locale, data]) => [locale, { ...data, ...LABELS[locale] }]));
/** A project that declares `declared` and falls back to English; the platform's packs arrive in every language, as at boot. */
function deployment(declared: string[]) {
  const i18n = createMemoryI18n();
  i18n.setDefaultLocale('en');
  i18n.setFallbackLocale('en');
  i18n.setSupportedLocales(declared);
  for (const [locale, data] of Object.entries(PACKS)) i18n.loadTranslations(locale, data);
  return Object.assign(i18n, { getFallbackLocale: () => 'en' });
}

const defOf = (packageId: string) => () => ({
  name: 'sys_user', label: 'User', _packageId: packageId,
  fields: { status: { label: 'Status', options: [{ value: 'active', label: 'Active' }] } },
});
const CREATED: ActivitySummaryMessage = { key: 'activityCreated', object: 'sys_user', label: 'Ana' };
const CHANGED: ActivitySummaryMessage = {
  key: 'fieldChanges', object: 'sys_user',
  changes: [{ field: 'status', from: { text: '∅' }, to: { text: 'Active', option: 'active' } }],
};
const lines = (i18n: ReturnType<typeof deployment>, locale: string, owner: string) => {
  const reader = readerSummaryLocale(i18n, locale, defOf(owner))!;
  return [composeActivitySummary(CREATED, reader), composeActivitySummary(CHANGED, reader)];
};

describe('[#47514] an activity line in a language the project does not declare', () => {
  it.each([
    ['A, German', ['en'], 'de', 'de'],
    ['B, Traditional Chinese', ['en', 'zh-Hans'], 'zh-Hant', 'zh-Hant'],
    ['CONTROL, Simplified Chinese', ['en', 'zh-Hans'], 'zh-Hans', 'zh-CN'],
  ])('case %s: the sentence and the names in it', (_case, declared, locale, held) => {
    const { label, fields } = LABELS[held].objects.sys_user;
    const sentence = (AuditTranslations as Record<string, any>)[held].messages.activityCreated as string;
    const [created, changed] = lines(deployment(declared), locale, PLATFORM);
    expect(created).toBe(sentence.replace(/\{\{\s*object\s*\}\}/, label).replace(/\{\{\s*(label|record|name)\s*\}\}/, 'Ana'));
    expect(changed).toContain(fields.status.label);
    expect(changed).toContain(fields.status.options.active);
  });

  it.each([
    [['en', 'de-DE'], 'de-DE', 'de', 'Aktiv'],
    [['en-GB'], 'en-GB', 'en', 'Active'],
  ])('[#47593] declares %j, renames in %s, read in %s: the project\'s names, and the platform\'s for the rest', (declared, regional, locale, active) => {
    const i18n = deployment(declared);
    i18n.loadTranslations(regional, { objects: { sys_user: { label: 'Own user', fields: { status: { label: 'Own status' } } } } });
    const [created, changed] = lines(i18n, locale, PLATFORM);
    expect(created).toContain('Own user');
    expect(changed).toContain('Own status');
    expect(changed).toContain(active);
    i18n.loadTranslations(regional, { objects: { sys_user: { fields: { status: { options: { active: 'Own active' } } } } } });
    expect(lines(i18n, locale, PLATFORM)[1]).toContain('Own active');
  });

  it('CONTROL: an object of a package that declares `i18n` is named in its declared languages', () => {
    const read = (declared: string[], locale: string) => {
      const i18n = deployment(declared);
      i18n.setPackageSourceLocale(PROJECT, 'en');
      return lines(i18n, locale, PROJECT)[1];
    };
    expect(read(['en'], 'de')).toContain('Status');
    expect(read(['en', 'zh-Hans'], 'zh-Hant')).toContain('状态');
  });
});
