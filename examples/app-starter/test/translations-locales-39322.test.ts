// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import fs from 'node:fs';
import path from 'node:path';
import { describe, it, expect } from 'vitest';
import { PLATFORM_LOCALE_TAGS } from '@objectstack/spec/system';

import stack from '../objectstack.config.js';
import { StarterTranslationBundle } from '../src/translations/index.js';

/**
 * The Starter ships every platform locale, one bundle file per locale.
 *
 * The eleven tags are written out here on purpose: a tag added to or dropped
 * from the platform table turns this red until the Starter follows. `zh-Hans`
 * is the write tag for Simplified Chinese; `zh-CN` is only a read alias, so
 * the Starter never writes it. Completeness of each bundle is the job of
 * `os i18n check --strict`; this pin holds the locale list, the files, and
 * that every non-source bundle carries the same keys as `zh-Hans`.
 */

const LOCALES = ['en', 'zh-Hans', 'zh-Hant', 'es', 'ar', 'fr', 'pt-BR', 'ru', 'de', 'ja', 'ko'];

const TRANSLATIONS_DIR = path.resolve(__dirname, '../src/translations');
/** What `scripts/ci/publish-starter-marketplace.mjs` sends as the listing's long text. */
const LISTING_DIR = path.resolve(__dirname, '../listing');

/** Every leaf path of a translation entry, as `a.b.c`, sorted. */
function leafPaths(value: unknown, prefix = ''): string[] {
  if (value === null || typeof value !== 'object') return [prefix];
  return Object.entries(value as Record<string, unknown>)
    .flatMap(([key, child]) => leafPaths(child, prefix ? `${prefix}.${key}` : key))
    .sort();
}

describe('Starter locales', () => {
  it('lists the platform locale table, in its order', () => {
    expect([...PLATFORM_LOCALE_TAGS]).toEqual(LOCALES);
    expect(stack.i18n?.supportedLocales).toEqual(LOCALES);
    expect(stack.i18n?.defaultLocale).toBe('en');
  });

  it('has one bundle file per locale and nothing else', () => {
    const files = fs.readdirSync(TRANSLATIONS_DIR).filter((f) => f.endsWith('.translation.ts')).sort();
    expect(files).toEqual(LOCALES.map((tag) => `${tag}.translation.ts`).sort());
    expect(Object.keys(StarterTranslationBundle)).toEqual(LOCALES);
  });

  it('has one marketplace listing text per locale and nothing else, each its own', () => {
    const files = fs.readdirSync(LISTING_DIR).sort();
    expect(files).toEqual(LOCALES.map((tag) => `${tag}.md`).sort());
    const texts = files.map((file) => fs.readFileSync(path.join(LISTING_DIR, file), 'utf8').trim());
    expect(texts.every((text) => text.length > 0)).toBe(true);
    expect(new Set(texts).size).toBe(LOCALES.length);
  });

  it('never writes zh-CN', () => {
    expect(stack.i18n?.supportedLocales).not.toContain('zh-CN');
    expect(Object.keys(StarterTranslationBundle)).not.toContain('zh-CN');
  });

  it('gives every translated locale the same keys as zh-Hans', () => {
    const reference = leafPaths(StarterTranslationBundle['zh-Hans']);
    expect(reference.length).toBeGreaterThan(0);
    for (const tag of LOCALES.filter((t) => t !== 'en' && t !== 'zh-Hans')) {
      expect({ tag, keys: leafPaths(StarterTranslationBundle[tag]) }).toEqual({ tag, keys: reference });
    }
  });
});
