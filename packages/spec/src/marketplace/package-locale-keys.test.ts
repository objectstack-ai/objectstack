// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { PLATFORM_LOCALE_TAGS } from '../system/platform-locales';
import { MarketplaceListingSchema } from './marketplace.zod';
import { resolvePackageL10nField } from './package-l10n';
import {
  CreatePackageRequestSchema,
  PackageLocaleSchema,
  PackageTranslationsSchema,
  UpdatePackageRequestSchema,
} from './package.zod';
import { TemplateManifestSchema } from './template-manifest.zod';

const keyed = (...tags: string[]) =>
  Object.fromEntries(tags.map((tag) => [tag, { displayName: `name in ${tag}` }]));

/** The rule before the platform's script tags were accepted. */
const BEFORE = /^[a-z]{2,3}(-[A-Z]{2})?$/;

describe('the locale keys of a listing\'s translations', () => {
  it.each([...PLATFORM_LOCALE_TAGS])('accepts the platform tag %s', (tag) => {
    expect(PackageTranslationsSchema.parse(keyed(tag))).toEqual(keyed(tag));
  });

  it.each([
    'en', 'zh', 'ja', 'fil',
    'en-US', 'zh-CN', 'zh-TW', 'zh-HK', 'pt-BR', 'pt-PT', 'ja-JP', 'es-ES', 'fil-PH',
  ])('still accepts %s', (tag) => {
    expect(BEFORE.test(tag)).toBe(true);
    expect(PackageTranslationsSchema.safeParse(keyed(tag)).success).toBe(true);
  });

  it.each([
    // not a tag
    '', 'EN', 'e', 'engl', 'english', 'zh_CN', 'zh-cn', 'zh-CHN', ' zh', 'zh-Hant ', '-zh', 'zh-',
    // a script the platform table does not name, or not as the table spells it
    'zh-Latn', 'en-Hans', 'zh-hant', 'zh-HANT', 'zh_Hant', 'Hant', 'zh-Hans-CN', 'zh-Hant-TW',
    // the alternatives are anchored as one group
    'xzh-Hant', 'zh-Hantx', 'zh-Hans|zh-Hant',
  ])('refuses %j', (tag) => {
    const result = PackageTranslationsSchema.safeParse(keyed(tag));
    expect(result.error?.issues).toMatchObject([{ code: 'invalid_key', path: [tag] }]);
  });

  it('refuses one bad key beside good ones, and names the accepted script tags', () => {
    const result = PackageTranslationsSchema.safeParse(keyed('en', 'zh-Hant', 'zh-Hant-TW'));
    expect(result.error?.issues).toMatchObject([{ code: 'invalid_key', path: ['zh-Hant-TW'] }]);
    const message = PackageLocaleSchema.safeParse('zh-Hant-TW').error?.issues[0]?.message;
    for (const tag of PLATFORM_LOCALE_TAGS.filter((t) => !BEFORE.test(t))) expect(message).toContain(tag);
  });

  it('publishes a JSON Schema pattern that accepts the same keys', () => {
    const { pattern } = z.toJSONSchema(PackageLocaleSchema) as { pattern: string };
    const published = new RegExp(pattern);
    for (const tag of [...PLATFORM_LOCALE_TAGS, 'zh', 'zh-CN', 'zh-TW']) expect(published.test(tag), tag).toBe(true);
    for (const tag of ['zh-Latn', 'en-Hans', 'zh-Hant-TW', 'xzh-Hant', 'EN']) expect(published.test(tag), tag).toBe(false);
  });

  it('holds on every shape that carries the map', () => {
    for (const schema of [
      CreatePackageRequestSchema, UpdatePackageRequestSchema, MarketplaceListingSchema, TemplateManifestSchema,
    ]) {
      expect(schema.shape.translations.safeParse(keyed('zh-Hans', 'zh-Hant')).success).toBe(true);
    }
  });

  it('serves a listing\'s zh-Hant text to a zh-TW reader', () => {
    const listing = UpdatePackageRequestSchema.parse({
      displayName: 'Customer Management',
      translations: {
        'zh-Hans': { displayName: '客户管理' },
        'zh-Hant': { displayName: '客戶管理' },
      },
    });
    expect(resolvePackageL10nField(listing, 'displayName', { locale: 'zh-TW' })).toBe('客戶管理');
    expect(resolvePackageL10nField(listing, 'displayName', { locale: 'zh-CN' })).toBe('客户管理');
  });
});
