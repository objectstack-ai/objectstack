// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect } from 'vitest';
import {
  resolvePackageL10n,
  resolvePackageL10nField,
  resolveScreenshotCaptions,
} from './package-l10n';
import { PackageTranslationSchema, PackageTranslationsSchema } from './package.zod';

describe('PackageTranslationSchema', () => {
  it('accepts a partial override', () => {
    expect(() => PackageTranslationSchema.parse({ displayName: '客户管理' })).not.toThrow();
  });

  it('accepts screenshot captions keyed by index', () => {
    expect(() => PackageTranslationSchema.parse({
      screenshotCaptions: { '0': 'Dashboard', '1': 'Inbox' },
    })).not.toThrow();
  });

  it('rejects displayName over 128 chars', () => {
    expect(() => PackageTranslationSchema.parse({ displayName: 'a'.repeat(129) })).toThrow();
  });
});

describe('PackageTranslationsSchema', () => {
  it('accepts BCP-47 locale tags', () => {
    const value = {
      en: { displayName: 'CRM' },
      'zh-CN': { displayName: '客户管理' },
      ja: { displayName: 'CRM' },
    };
    expect(() => PackageTranslationsSchema.parse(value)).not.toThrow();
  });

  it('rejects malformed locale tags', () => {
    expect(() => PackageTranslationsSchema.parse({ EN: { displayName: 'x' } })).toThrow();
    expect(() => PackageTranslationsSchema.parse({ 'zh_CN': { displayName: 'x' } })).toThrow();
  });
});

describe('resolvePackageL10nField', () => {
  const pkg = {
    display_name: 'Customer Management',
    description: 'Manage customers',
    translations: {
      zh: { displayName: '客户管理', description: '管理你的客户' },
      'zh-CN': { displayName: '客户管理（简体）' },
      ja: { displayName: '顧客管理' },
    },
  };

  it('returns the exact-locale match first', () => {
    expect(resolvePackageL10nField(pkg, 'displayName', { locale: 'zh-CN' }))
      .toBe('客户管理（简体）');
  });

  it('falls back to language-only when region missing', () => {
    expect(resolvePackageL10nField(pkg, 'displayName', { locale: 'zh-TW' }))
      .toBe('客户管理');
  });

  it('falls back to fallbackLocale before the base column', () => {
    expect(resolvePackageL10nField({
      display_name: 'Base',
      translations: { en: { displayName: 'English' } },
    }, 'displayName', { locale: 'ko' })).toBe('English');
  });

  it('falls back to base snake_case column when no translation matches', () => {
    expect(resolvePackageL10nField(pkg, 'displayName', { locale: 'ko' }))
      .toBe('Customer Management');
  });

  it('falls back to base camelCase column too', () => {
    expect(resolvePackageL10nField({ displayName: 'Inline' }, 'displayName', { locale: 'ko' }))
      .toBe('Inline');
  });

  it('returns undefined when neither translation nor base is set', () => {
    expect(resolvePackageL10nField({}, 'displayName', { locale: 'en' })).toBeUndefined();
  });

  it('honours a custom fallbackLocale', () => {
    expect(resolvePackageL10nField(pkg, 'displayName', { locale: 'ko', fallbackLocale: 'ja' }))
      .toBe('顧客管理');
  });
});

/** A listing with one named entry per locale, in the given key order. */
const listing = (...codes: string[]) => ({
  display_name: 'base',
  translations: Object.fromEntries(codes.map((code) => [code, { displayName: code }])),
});

/** [reader, listing keys in order, the entry the reader gets] */
const LOCALE_CASES: ReadonlyArray<[string, string[], string]> = [
  // Both scripts, both key orders: the reader's own script, never the first key.
  ...(['zh-TW', 'zh-HK', 'zh-MO', 'zh-Hant-TW', 'zh-Hant-US', 'zh-tw'] as const).flatMap(
    (reader): Array<[string, string[], string]> => [
      [reader, ['en', 'zh-Hans', 'zh-Hant'], 'zh-Hant'],
      [reader, ['en', 'zh-Hant', 'zh-Hans'], 'zh-Hant'],
    ],
  ),
  ...(['zh-CN', 'zh-SG', 'zh', 'zh-Hans-CN'] as const).flatMap(
    (reader): Array<[string, string[], string]> => [
      [reader, ['en', 'zh-Hans', 'zh-Hant'], 'zh-Hans'],
      [reader, ['en', 'zh-Hant', 'zh-Hans'], 'zh-Hans'],
    ],
  ),
  // Region-tagged keys, read by the table tags the console reports.
  ['zh-Hant', ['zh-CN', 'zh-TW'], 'zh-TW'],
  ['zh-HK', ['zh-CN', 'zh-TW'], 'zh-TW'],
  ['zh-Hans', ['zh-TW', 'zh-CN'], 'zh-CN'],
  // A bare `zh` entry is Simplified: it does not come before a Traditional one.
  ['zh-TW', ['zh', 'zh-Hant'], 'zh-Hant'],
  ['zh-SG', ['zh-CN', 'zh'], 'zh'],
  // One Chinese entry only: it still answers every Chinese reader.
  ['zh-TW', ['en', 'zh-Hans'], 'zh-Hans'],
  ['zh-CN', ['en', 'zh-Hant'], 'zh-Hant'],
  ['zh', ['en', 'zh-Hant'], 'zh-Hant'],
  // Other languages: exact, bare language, key order, fallback, as before.
  ['pt-PT', ['en', 'pt-BR'], 'pt-BR'],
  ['pt-PT', ['pt-BR', 'pt'], 'pt'],
  ['pt', ['pt-PT', 'pt-BR'], 'pt-PT'],
  ['pt-BR', ['pt-PT', 'pt'], 'pt'],
  ['en-GB', ['en-US', 'en'], 'en'],
  ['es-MX', ['en', 'es-AR', 'es-ES'], 'es-AR'],
  ['nl', ['en', 'nl-NL', 'nl-BE'], 'nl-NL'],
  ['ko', ['en', 'zh-Hans'], 'en'],
];

describe('the listing entry a reader gets', () => {
  it.each(LOCALE_CASES)('%s of %j reads %s', (locale, keys, expected) => {
    expect(resolvePackageL10nField(listing(...keys), 'displayName', { locale })).toBe(expected);
  });

  it('an entry without the asked field falls through to the next one of the chain', () => {
    const row = {
      translations: {
        en: { displayName: 'CRM', tagline: 'Deals', readme: '# CRM' },
        'zh-Hans': { displayName: '客户管理', tagline: '商机' },
        'zh-Hant': { displayName: '客戶管理' },
      },
    };
    expect(resolvePackageL10n(row, { locale: 'zh-TW' })).toMatchObject({
      displayName: '客戶管理', // zh-Hant
      tagline: '商机', // zh-Hans, before English
      readme: '# CRM', // no Chinese entry carries one
    });
  });
});

describe('resolvePackageL10n', () => {
  it('resolves every translatable field', () => {
    const result = resolvePackageL10n({
      display_name: 'CRM',
      description: 'Manage customers',
      readme: '# CRM',
      translations: {
        zh: { displayName: '客户管理', description: '管理客户', readme: '# 客户管理', tagline: '简单 CRM' },
      },
    }, { locale: 'zh' });

    expect(result).toMatchObject({
      displayName: '客户管理',
      description: '管理客户',
      readme: '# 客户管理',
      tagline: '简单 CRM',
    });
  });
});

describe('resolveScreenshotCaptions', () => {
  it('merges fallback then language then exact locale', () => {
    const captions = resolveScreenshotCaptions({
      translations: {
        en: { screenshotCaptions: { '0': 'Dashboard', '1': 'Inbox', '2': 'Settings' } },
        zh: { screenshotCaptions: { '0': '仪表盘', '1': '收件箱' } },
        'zh-CN': { screenshotCaptions: { '0': '仪表板' } },
      },
    }, { locale: 'zh-CN' });

    expect(captions).toEqual({
      '0': '仪表板',   // zh-CN wins
      '1': '收件箱',   // zh fills in
      '2': 'Settings', // en fallback fills in
    });
  });

  it.each([
    [['en', 'zh-Hans', 'zh-Hant']],
    [['zh-Hant', 'zh-Hans', 'en']],
  ])('merges over the same chain as the other fields, key order %j', (keys) => {
    const captions: Record<string, Record<string, string>> = {
      en: { '0': 'Dashboard', '1': 'Inbox', '2': 'Settings' },
      'zh-Hans': { '0': '仪表盘', '1': '收件箱' },
      'zh-Hant': { '0': '儀表板' },
    };
    const row = { translations: Object.fromEntries(keys.map((k) => [k, { screenshotCaptions: captions[k] }])) };
    expect(resolveScreenshotCaptions(row, { locale: 'zh-TW' }))
      .toEqual({ '0': '儀表板', '1': '收件箱', '2': 'Settings' });
    expect(resolveScreenshotCaptions(row, { locale: 'zh-CN' }))
      .toEqual({ '0': '仪表盘', '1': '收件箱', '2': 'Settings' });
  });

  it('the requested locale wins over its bare language when it is also the fallback', () => {
    expect(resolveScreenshotCaptions({
      translations: {
        'en-US': { screenshotCaptions: { '0': 'Color' } },
        en: { screenshotCaptions: { '0': 'Colour' } },
      },
    }, { locale: 'en-US', fallbackLocale: 'en-US' })).toEqual({ '0': 'Color' });
  });

  it('returns undefined when no translation has captions', () => {
    expect(resolveScreenshotCaptions({ translations: { en: { displayName: 'x' } } }, { locale: 'zh' }))
      .toBeUndefined();
  });
});
