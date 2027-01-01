// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#47514] A mail template's option hole prints a platform object's option in
 * the recipient's own language when the project does not declare it.
 */

import { describe, it, expect } from 'vitest';
import { createMemoryI18n } from '@objectstack/core';
import { buildOptionLabelTable } from './option-label-table.js';

const PLATFORM = 'com.objectstack.platform';
const PROJECT = 'com.example.shop';
const pack = (active: string) => ({ objects: { sys_user: { fields: { status: { options: { active } } } } } });
const PACKS: Record<string, Record<string, any>> = {
  en: pack('Active'), 'zh-CN': pack('有效'), 'zh-Hant': pack('有效中'), de: pack('Aktiv'),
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

const printed = (i18n: ReturnType<typeof deployment>, locale: string, owner: string) => buildOptionLabelTable(
  ['{{ status | option:sys_user.status }}'], locale, {
    getObject: () => ({
      name: 'sys_user', label: 'User', _packageId: owner,
      fields: { status: { name: 'status', label: 'Status', type: 'select', options: [{ value: 'active', label: 'Active' }] } },
    }),
    i18n,
  },
)!['sys_user.status'].active;

describe('[#47514] a mail in a language the project does not declare', () => {
  it.each([
    ['A, German', ['en'], 'de', 'Aktiv'],
    ['B, Traditional Chinese', ['en', 'zh-Hans'], 'zh-Hant', '有效中'],
    ['CONTROL, Simplified Chinese', ['en', 'zh-Hans'], 'zh-Hans', '有效'],
  ])('case %s: the option of a platform object', (_case, declared, locale, label) => {
    expect(printed(deployment(declared), locale, PLATFORM)).toBe(label);
  });

  it('CONTROL: an object of a package that declares `i18n` prints its declared languages', () => {
    const declaring = (declared: string[]) => {
      const i18n = deployment(declared);
      i18n.setPackageSourceLocale(PROJECT, 'en');
      return i18n;
    };
    expect(printed(declaring(['en']), 'de', PROJECT)).toBe('Active');
    expect(printed(declaring(['en', 'zh-Hans']), 'zh-Hant', PROJECT)).toBe('有效');
  });
});
