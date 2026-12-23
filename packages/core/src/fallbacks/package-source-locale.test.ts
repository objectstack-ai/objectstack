// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#43800] What each loaded package said about the language its text is
 * written in, as the i18n service holds it after a load.
 */

import { describe, it, expect } from 'vitest';
import { createMemoryI18n } from './memory-i18n.js';
import { recordPackageSourceLocales } from './package-source-locale.js';

function recorded(artifact: unknown, packageId = 'com.example.app', i18n = createMemoryI18n()) {
  recordPackageSourceLocales(i18n, artifact, packageId);
  return i18n;
}

describe('recordPackageSourceLocales', () => {
  it('a package without an `i18n` block declares nothing', () => {
    expect(recorded({ manifest: { id: 'com.example.app' } }).getPackageSourceLocale('com.example.app')).toBeUndefined();
  });

  it('`sourceLocale` is the declaration, else `defaultLocale`', () => {
    const app = 'com.example.app';
    expect(recorded({ i18n: { defaultLocale: 'en', sourceLocale: 'zh-CN' } }).getPackageSourceLocale(app)).toBe('zh-CN');
    expect(recorded({ i18n: { defaultLocale: 'en' } }).getPackageSourceLocale(app)).toBe('en');
    expect(recorded({ manifest: { id: app, i18n: { defaultLocale: 'ja' } } }).getPackageSourceLocale(app)).toBe('ja');
    expect(recorded({ i18n: { supportedLocales: ['en'] } }).getPackageSourceLocale(app)).toBeUndefined();
  });

  it('the block of a stack with several packages counts for each of them, unless one has its own', () => {
    const i18n = recorded({
      i18n: { defaultLocale: 'en' },
      packages: [
        { manifest: { id: 'com.example.sales' } },
        { manifest: { id: 'com.example.gongdan', i18n: { defaultLocale: 'zh-CN' } } },
      ],
    }, 'com.example.stack');
    expect(i18n.getPackageSourceLocale('com.example.stack')).toBe('en');
    expect(i18n.getPackageSourceLocale('com.example.sales')).toBe('en');
    expect(i18n.getPackageSourceLocale('com.example.gongdan')).toBe('zh-CN');
  });

  it('a new version that dropped its block clears the old declaration', () => {
    const i18n = recorded({ i18n: { defaultLocale: 'en' } });
    recorded({}, 'com.example.app', i18n);
    expect(i18n.getPackageSourceLocale('com.example.app')).toBeUndefined();
  });

  it('a service without the setter is left alone', () => {
    expect(() => recordPackageSourceLocales({}, { i18n: { defaultLocale: 'en' } }, 'com.example.app')).not.toThrow();
  });
});
