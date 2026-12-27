// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#43390 — a listing with a Simplified and a Traditional entry was
 * shown to a Traditional Chinese viewer in whichever came first. The console
 * resolves a listing's text itself (`usePackageL10n.ts`), the spec resolves it
 * for every other caller (`resolvePackageL10nField`): the last block holds the
 * two to one answer.
 */

import { describe, expect, it } from 'vitest';
import { resolvePackageL10nField } from '@objectstack/spec/marketplace';
import { suggestedGrantLabel } from '../installPreview';
import { localizePackage, matchingLocales } from '../usePackageL10n';

/** A listing with one named entry per locale, in the given key order. */
const listing = (keys: readonly string[]) => ({
  manifest_id: 'app.acme.crm',
  display_name: 'base',
  description: null,
  translations: Object.fromEntries(keys.map((code) => [code, { displayName: code }])),
});

const nameFor = (reader: string, keys: readonly string[]) => localizePackage(listing(keys), reader).displayName;

describe('the listing entry a marketplace viewer reads (objectstack#43390)', () => {
  it.each(['zh-Hant', 'zh-TW', 'zh-HK', 'zh-MO'])('%s reads the Traditional entry in either key order', (reader) => {
    expect(nameFor(reader, ['en', 'zh-Hans', 'zh-Hant'])).toBe('zh-Hant');
    expect(nameFor(reader, ['en', 'zh-Hant', 'zh-Hans'])).toBe('zh-Hant');
  });

  it.each(['zh-Hans', 'zh-CN', 'zh-SG', 'zh'])('%s reads the Simplified entry in either key order', (reader) => {
    expect(nameFor(reader, ['en', 'zh-Hans', 'zh-Hant'])).toBe('zh-Hans');
    expect(nameFor(reader, ['en', 'zh-Hant', 'zh-Hans'])).toBe('zh-Hans');
  });

  it('region-tagged entries are read by script too', () => {
    expect(nameFor('zh-Hant', ['zh-CN', 'zh-TW'])).toBe('zh-TW');
    expect(nameFor('zh-Hans', ['zh-TW', 'zh-CN'])).toBe('zh-CN');
  });

  it('the only Chinese entry still answers every Chinese viewer', () => {
    expect(nameFor('zh-TW', ['en', 'zh-Hans'])).toBe('zh-Hans');
    expect(nameFor('zh-CN', ['en', 'zh-Hant'])).toBe('zh-Hant');
  });

  it('an entry without the asked field falls through to the next one of the chain', () => {
    const { displayName, tagline, readme } = localizePackage({
      ...listing([]),
      translations: {
        en: { displayName: 'CRM', tagline: 'Deals', readme: '# CRM' },
        'zh-Hans': { displayName: '客户管理', tagline: '商机' },
        'zh-Hant': { displayName: '客戶管理' },
      },
    }, 'zh-TW');
    expect({ displayName, tagline, readme }).toEqual({ displayName: '客戶管理', tagline: '商机', readme: '# CRM' });
  });

  it('a suggested permission set is named in the viewer\'s script', () => {
    const preview = {
      suggestedGrantLabels: { crm_user: 'CRM User' },
      suggestedGrantTranslations: { crm_user: { 'zh-CN': 'CRM 用户', 'zh-TW': 'CRM 使用者' } },
    };
    expect(suggestedGrantLabel(preview, 'crm_user', 'zh-Hant')).toBe('CRM 使用者');
    expect(suggestedGrantLabel(preview, 'crm_user', 'zh-Hans')).toBe('CRM 用户');
  });

  it('lists only entries the listing has', () => {
    expect(matchingLocales(['en', 'zh-Hans', 'zh-Hant'], 'zh-TW')).toEqual(['zh-Hant', 'zh-Hans']);
    expect(matchingLocales(['en'], 'zh-TW')).toEqual([]);
  });
});

describe('the console and the spec resolver give one answer (objectstack#43390)', () => {
  const READERS = [
    'zh', 'zh-Hans', 'zh-Hant', 'zh-CN', 'zh-SG', 'zh-TW', 'zh-HK', 'zh-MO', 'zh-Hant-TW', 'zh-Hant-US', 'zh-tw', 'zh_TW',
    'pt', 'pt-BR', 'pt-PT', 'en', 'en-US', 'en-GB', 'es-MX', 'ja-JP', 'ko',
  ];
  const LISTINGS = [
    ['en', 'zh-Hans', 'zh-Hant'], ['zh-Hant', 'zh-Hans', 'en'], ['zh-CN', 'zh-TW'], ['zh-TW', 'zh-CN'],
    ['zh', 'zh-Hant'], ['zh-Hant', 'zh'], ['zh-CN', 'zh'], ['en', 'zh-Hans'], ['en', 'zh-Hant'], ['zh-HK', 'zh-MO', 'zh-CN'],
    ['pt-PT', 'pt-BR'], ['pt-BR', 'pt'], ['en-US', 'en'], ['en-US'], ['es-AR', 'es-ES'], ['ja'], [],
  ];

  it.each(READERS)('%s', (reader) => {
    for (const keys of LISTINGS) {
      const row = listing(keys);
      expect({ keys, name: localizePackage(row, reader).displayName })
        .toEqual({ keys, name: resolvePackageL10nField(row, 'displayName', { locale: reader }) });
    }
  });
});
