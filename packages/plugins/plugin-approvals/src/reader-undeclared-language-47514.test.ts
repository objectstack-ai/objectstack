// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#47514] An approval names a platform object, flow, step and position in the
 * reader's own language when the project does not declare it, and its refusals
 * are worded from the same language.
 */

import { describe, it, expect } from 'vitest';
import { createMemoryI18n } from '@objectstack/core';
import { ApprovalService } from './approval-service.js';
import { flowLabelKey, positionLabelKey, readerLabelsFor } from './reader-locale-labels.js';

const PLATFORM = 'com.objectstack.platform';
const PROJECT = 'com.example.shop';
const nest = (flat: Record<string, string>) => {
  const out: Record<string, any> = {};
  for (const [key, text] of Object.entries(flat)) {
    const parts = key.split('.');
    let node = out;
    for (const part of parts.slice(0, -1)) node = node[part] ??= {};
    node[parts.at(-1)!] = text;
  }
  return out;
};
const pack = (object: string, flow: string, position: string, refusal: string) => nest({
  'objects.sys_user.label': object,
  [flowLabelKey('user_review')]: flow,
  [positionLabelKey('platform_admin')]: position,
  'errors.approval_recall_not_submitter': refusal,
});
const PACKS: Record<string, Record<string, any>> = {
  en: pack('User', 'User review', 'Platform administrator', 'Only the submitter can recall it.'),
  'zh-CN': pack('用户', '用户审核', '平台管理员', '只有提交人可以撤回。'),
  'zh-Hant': pack('使用者', '使用者審核', '平台管理者', '只有提交者可以撤回。'),
  de: pack('Benutzer', 'Benutzerprüfung', 'Plattformadministrator', 'Nur der Einreicher kann zurückziehen.'),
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

const CASES = [
  ['A, German', ['en'], 'de', 'de'],
  ['B, Traditional Chinese', ['en', 'zh-Hans'], 'zh-Hant', 'zh-Hant'],
  ['CONTROL, Simplified Chinese', ['en', 'zh-Hans'], 'zh-Hans', 'zh-CN'],
] as const;
const text = (locale: string, key: string): string =>
  key.split('.').reduce<any>((node, part) => node[part], PACKS[locale]);
const ownedBy = (packageId: string) => ({
  getSchema: (name: string) => ({ name, label: 'User', _packageId: packageId }),
  registry: { getItem: (_type: string, name: string) => ({ name, _packageId: packageId }) },
});

describe('[#47514] an approval in a language the project does not declare', () => {
  it.each(CASES)('case %s: the object, flow and position read in it', (_case, declared, locale, held) => {
    const labels = readerLabelsFor(deployment([...declared]), locale, ownedBy(PLATFORM))!;
    expect(labels.objectLabel('sys_user')).toBe(text(held, 'objects.sys_user.label'));
    expect(labels.flowLabel('user_review')).toBe(text(held, flowLabelKey('user_review')));
    expect(labels.positionLabel('platform_admin')).toBe(text(held, positionLabelKey('platform_admin')));
  });

  it.each(CASES)('case %s: a refusal is worded in it', (_case, declared, locale, held) => {
    const i18n = deployment([...declared]);
    const service = new ApprovalService({
      engine: {}, messageTranslator: () => (key: string, at: string, params?: Record<string, unknown>) => i18n.t(key, at, params),
      i18nServiceSource: () => i18n,
    } as never);
    expect((service as any).userFacingRefusal('approval_recall_not_submitter', { locale })).toBe(text(held, 'errors.approval_recall_not_submitter'));
  });

  it('CONTROL: the items of a package that declares `i18n` are read in its declared languages', () => {
    const read = (declared: string[], locale: string) => {
      const i18n = deployment(declared);
      i18n.setPackageSourceLocale(PROJECT, 'en');
      const labels = readerLabelsFor(i18n, locale, ownedBy(PROJECT))!;
      return [labels.objectLabel('sys_user'), labels.flowLabel('user_review')];
    };
    expect(read(['en'], 'de')).toEqual(['User', 'User review']);
    expect(read(['en', 'zh-Hans'], 'zh-Hant')).toEqual(['用户', '用户审核']);
  });
});
