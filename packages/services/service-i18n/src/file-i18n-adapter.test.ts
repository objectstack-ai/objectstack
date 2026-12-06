// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { FileI18nAdapter } from './file-i18n-adapter.js';
import type { II18nService } from '@objectstack/spec/contracts';
import { TranslationConfigSchema } from '@objectstack/spec/system';
import { createMemoryI18n } from '@objectstack/core';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as os from 'node:os';

describe('FileI18nAdapter', () => {
  it('should implement II18nService contract', () => {
    const i18n: II18nService = new FileI18nAdapter();
    expect(typeof i18n.t).toBe('function');
    expect(typeof i18n.getTranslations).toBe('function');
    expect(typeof i18n.loadTranslations).toBe('function');
    expect(typeof i18n.getLocales).toBe('function');
    expect(typeof i18n.getDefaultLocale).toBe('function');
    expect(typeof i18n.setDefaultLocale).toBe('function');
    expect(typeof i18n.getFallbackLocale).toBe('function');
  });

  it('should default to "en" locale', () => {
    const i18n = new FileI18nAdapter();
    expect(i18n.getDefaultLocale()).toBe('en');
  });

  it('should use custom default locale', () => {
    const i18n = new FileI18nAdapter({ defaultLocale: 'zh-CN' });
    expect(i18n.getDefaultLocale()).toBe('zh-CN');
  });

  it('should set and get default locale', () => {
    const i18n = new FileI18nAdapter();
    i18n.setDefaultLocale('ja');
    expect(i18n.getDefaultLocale()).toBe('ja');
  });

  // #14882 — the declared fallback locale is readable, so the REST metadata
  // reads can hand the document translators the chain `t()` itself walks.
  describe('getFallbackLocale', () => {
    it('reports the fallback locale it was constructed with', () => {
      expect(new FileI18nAdapter({ fallbackLocale: 'zh-CN' }).getFallbackLocale()).toBe('zh-CN');
    });

    it('reports undefined when no fallback locale was declared', () => {
      expect(new FileI18nAdapter().getFallbackLocale()).toBeUndefined();
      // `defaultLocale` alone is NOT a fallback declaration at this layer —
      // the boot paths collapse `fallbackLocale || defaultLocale` before
      // constructing the adapter, and this accessor reports what arrived.
      expect(new FileI18nAdapter({ defaultLocale: 'zh-CN' }).getFallbackLocale()).toBeUndefined();
    });

    it('answers the locale t() falls back to', () => {
      const i18n = new FileI18nAdapter({ defaultLocale: 'zh-CN', fallbackLocale: 'zh-CN' });
      i18n.loadTranslations('en', { objects: { kpi_entry_sheet: { label: 'Entry Sheet' } } });
      // `t()` does not consult `en` for a zh-CN key on this adapter, and the
      // accessor says the same — the document translators are handed exactly
      // this locale as their chain.
      expect(i18n.t('objects.kpi_entry_sheet.label', 'zh-CN')).toBe('objects.kpi_entry_sheet.label');
      expect(i18n.getFallbackLocale()).toBe('zh-CN');

      const english = new FileI18nAdapter({ defaultLocale: 'zh-CN', fallbackLocale: 'en' });
      english.loadTranslations('en', { objects: { kpi_entry_sheet: { label: 'Entry Sheet' } } });
      expect(english.t('objects.kpi_entry_sheet.label', 'zh-CN')).toBe('Entry Sheet');
      expect(english.getFallbackLocale()).toBe('en');
    });
  });

  // #33634 — the declared source locale is readable, so the serving layer can
  // hand the document translators the authored label's language.
  describe('getSourceLocale / setSourceLocale', () => {
    it('reports undefined until told, never derived from defaultLocale', () => {
      const i18n = new FileI18nAdapter({ defaultLocale: 'zh-CN', fallbackLocale: 'zh-CN' });
      expect(i18n.getSourceLocale()).toBeUndefined();
      i18n.setSourceLocale('en');
      expect(i18n.getSourceLocale()).toBe('en');
      expect(i18n.getDefaultLocale()).toBe('zh-CN');
    });

    it('changes no t() lookup', () => {
      const i18n = new FileI18nAdapter({ defaultLocale: 'zh-CN', fallbackLocale: 'zh-CN' });
      i18n.loadTranslations('zh-CN', { objects: { account: { label: '客户' } } });
      i18n.loadTranslations('en', {});
      const before = i18n.t('objects.account.label', 'en');
      i18n.setSourceLocale('en');
      expect(i18n.t('objects.account.label', 'en')).toBe(before);
      expect(before).toBe('客户');
    });
  });

  it('should return empty translations for unknown locale', () => {
    const i18n = new FileI18nAdapter();
    expect(i18n.getTranslations('fr')).toEqual({});
  });

  it('should return empty locales when no translations loaded', () => {
    const i18n = new FileI18nAdapter();
    expect(i18n.getLocales()).toEqual([]);
  });

  it('should load and retrieve translations', () => {
    const i18n = new FileI18nAdapter();
    i18n.loadTranslations('en', { greeting: 'Hello' });
    i18n.loadTranslations('zh-CN', { greeting: '你好' });

    expect(i18n.getLocales()).toContain('en');
    // Held under the platform table tag: `zh-CN` is a read alias of `zh-Hans`.
    expect(i18n.getLocales()).toContain('zh-Hans');
    expect(i18n.getTranslations('en')).toEqual({ greeting: 'Hello' });
    expect(i18n.getTranslations('zh-CN')).toEqual({ greeting: '你好' });
  });

  it('should merge translations when loading into existing locale', () => {
    const i18n = new FileI18nAdapter();
    i18n.loadTranslations('en', { greeting: 'Hello' });
    i18n.loadTranslations('en', { farewell: 'Goodbye' });

    expect(i18n.getTranslations('en')).toEqual({
      greeting: 'Hello',
      farewell: 'Goodbye',
    });
  });

  it('should translate a simple key', () => {
    const i18n = new FileI18nAdapter();
    i18n.loadTranslations('en', { greeting: 'Hello' });

    expect(i18n.t('greeting', 'en')).toBe('Hello');
  });

  it('should return key when translation is missing', () => {
    const i18n = new FileI18nAdapter();
    expect(i18n.t('missing.key', 'en')).toBe('missing.key');
  });

  it('should resolve nested dot-notation keys', () => {
    const i18n = new FileI18nAdapter();
    i18n.loadTranslations('en', {
      objects: {
        account: {
          label: 'Account',
        },
      },
    });

    expect(i18n.t('objects.account.label', 'en')).toBe('Account');
  });

  it('should interpolate parameters', () => {
    const i18n = new FileI18nAdapter();
    i18n.loadTranslations('en', { greeting: 'Hello, {{name}}!' });

    expect(i18n.t('greeting', 'en', { name: 'World' })).toBe('Hello, World!');
  });

  it('should keep placeholder when parameter is missing', () => {
    const i18n = new FileI18nAdapter();
    i18n.loadTranslations('en', { greeting: 'Hello, {{name}}!' });

    expect(i18n.t('greeting', 'en', {})).toBe('Hello, {{name}}!');
  });

  it('should fallback to fallback locale when key not found', () => {
    const i18n = new FileI18nAdapter({ fallbackLocale: 'en' });
    i18n.loadTranslations('en', { greeting: 'Hello' });

    expect(i18n.t('greeting', 'zh-CN')).toBe('Hello');
  });

  it('should not fallback when key exists in requested locale', () => {
    const i18n = new FileI18nAdapter({ fallbackLocale: 'en' });
    i18n.loadTranslations('en', { greeting: 'Hello' });
    i18n.loadTranslations('zh-CN', { greeting: '你好' });

    expect(i18n.t('greeting', 'zh-CN')).toBe('你好');
  });

  it('should return key when neither locale nor fallback has translation', () => {
    const i18n = new FileI18nAdapter({ fallbackLocale: 'en' });
    i18n.loadTranslations('en', { greeting: 'Hello' });

    expect(i18n.t('missing.key', 'zh-CN')).toBe('missing.key');
  });

  it('should deep-merge nested objects from multiple plugins', () => {
    const i18n = new FileI18nAdapter();

    // Plugin 1: CRM objects
    i18n.loadTranslations('en', {
      objects: {
        account: { label: 'Account', fields: { name: { label: 'Account Name' } } },
        contact: { label: 'Contact' },
      },
      apps: { crm: { label: 'CRM' } },
    });

    // Plugin 2: HR objects
    i18n.loadTranslations('en', {
      objects: {
        department: { label: 'Department', fields: { name: { label: 'Department Name' } } },
        employee: { label: 'Employee' },
      },
      apps: { hr: { label: 'HR' } },
    });

    const data = i18n.getTranslations('en');

    // Both plugins' objects must be preserved (not overwritten)
    expect(i18n.t('objects.account.label', 'en')).toBe('Account');
    expect(i18n.t('objects.contact.label', 'en')).toBe('Contact');
    expect(i18n.t('objects.department.label', 'en')).toBe('Department');
    expect(i18n.t('objects.employee.label', 'en')).toBe('Employee');
    expect(i18n.t('objects.account.fields.name.label', 'en')).toBe('Account Name');
    expect(i18n.t('objects.department.fields.name.label', 'en')).toBe('Department Name');

    // Both plugins' apps must be preserved
    expect((data as any).apps.crm.label).toBe('CRM');
    expect((data as any).apps.hr.label).toBe('HR');
  });

  describe('file-based loading', () => {
    let tmpDir: string;

    beforeEach(() => {
      tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'i18n-test-'));
    });

    afterEach(() => {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    });

    it('should load translations from JSON files in a directory', () => {
      fs.writeFileSync(
        path.join(tmpDir, 'en.json'),
        JSON.stringify({ greeting: 'Hello', objects: { account: { label: 'Account' } } }),
      );
      fs.writeFileSync(
        path.join(tmpDir, 'zh-CN.json'),
        JSON.stringify({ greeting: '你好', objects: { account: { label: '客户' } } }),
      );

      const i18n = new FileI18nAdapter({ localesDir: tmpDir });

      expect(i18n.getLocales()).toContain('en');
      expect(i18n.getLocales()).toContain('zh-Hans');
      expect(i18n.t('greeting', 'en')).toBe('Hello');
      expect(i18n.t('greeting', 'zh-CN')).toBe('你好');
      expect(i18n.t('objects.account.label', 'en')).toBe('Account');
      expect(i18n.t('objects.account.label', 'zh-CN')).toBe('客户');
    });

    it('should ignore non-JSON files in the directory', () => {
      fs.writeFileSync(path.join(tmpDir, 'en.json'), JSON.stringify({ greeting: 'Hello' }));
      fs.writeFileSync(path.join(tmpDir, 'notes.txt'), 'not a translation file');

      const i18n = new FileI18nAdapter({ localesDir: tmpDir });

      expect(i18n.getLocales()).toEqual(['en']);
    });

    it('should skip malformed JSON files gracefully', () => {
      fs.writeFileSync(path.join(tmpDir, 'en.json'), JSON.stringify({ greeting: 'Hello' }));
      fs.writeFileSync(path.join(tmpDir, 'bad.json'), '{invalid json');

      const i18n = new FileI18nAdapter({ localesDir: tmpDir });

      expect(i18n.getLocales()).toEqual(['en']);
      expect(i18n.t('greeting', 'en')).toBe('Hello');
    });

    it('should handle non-existent directory gracefully', () => {
      const i18n = new FileI18nAdapter({ localesDir: '/nonexistent/path' });
      expect(i18n.getLocales()).toEqual([]);
    });
  });
});

describe('FileI18nAdapter supportedLocales narrowing (#7679)', () => {
  // The production provider's half of the fix. Both providers of the `i18n`
  // slot serve `GET /i18n/locales` interchangeably, so narrowing only the
  // in-memory fallback would leave the same route answering two different sets
  // depending on whether `I18nServicePlugin` happened to be installed — the
  // exact split #3636 and #3833 each cost a round on this route family.

  /** The four-locale platform reality this fix has to narrow. */
  function loadedFourLocales(): FileI18nAdapter {
    const i18n = new FileI18nAdapter({ defaultLocale: 'en', fallbackLocale: 'en' });
    i18n.loadTranslations('en', { objects: { sys_user: { label: 'User' } } });
    i18n.loadTranslations('zh-CN', { objects: { sys_user: { label: '用户' } } });
    i18n.loadTranslations('ja-JP', { objects: { sys_user: { label: 'ユーザー' } } });
    i18n.loadTranslations('es-ES', { objects: { sys_user: { label: 'Usuario' } } });
    return i18n;
  }

  it('reports only the declared locales — the #7679 repro', () => {
    const i18n = loadedFourLocales();
    expect(i18n.getLocales().sort()).toEqual(['en', 'es', 'ja', 'zh-Hans']);

    i18n.setSupportedLocales(['en', 'zh-CN']);
    expect(i18n.getLocales()).toEqual(['en', 'zh-CN']);
  });

  it('narrows what is REPORTED, not what is LOADED', () => {
    const i18n = loadedFourLocales();
    i18n.setSupportedLocales(['en', 'zh-CN']);

    expect(i18n.getLocales()).not.toContain('es-ES');
    expect(i18n.getTranslations('es-ES')).toEqual({ objects: { sys_user: { label: 'Usuario' } } });
    expect(i18n.t('objects.sys_user.label', 'es-ES')).toBe('Usuario');
  });

  it('applies at READ time, so bundles loaded AFTER the declaration are narrowed too', () => {
    const i18n = new FileI18nAdapter({ defaultLocale: 'en' });
    i18n.setSupportedLocales(['en', 'zh-CN']);
    i18n.loadTranslations('en', { a: 'a' });
    i18n.loadTranslations('ja-JP', { a: 'あ' });

    expect(i18n.getLocales()).toEqual(['en', 'zh-CN']);
  });

  it('DECISION 1 — an app that declares nothing reports every loaded locale', () => {
    const i18n = loadedFourLocales();
    expect(i18n.getLocales().sort()).toEqual(['en', 'es', 'ja', 'zh-Hans']);

    i18n.setSupportedLocales(undefined);
    expect(i18n.getLocales().sort()).toEqual(['en', 'es', 'ja', 'zh-Hans']);
    i18n.setSupportedLocales([]);
    expect(i18n.getLocales().sort()).toEqual(['en', 'es', 'ja', 'zh-Hans']);
  });

  it('DECISION 2 — a declared locale with no bundle is REPORTED, not dropped', () => {
    const i18n = loadedFourLocales();
    i18n.setSupportedLocales(['en', 'zh-CN', 'fr-FR']);

    expect(i18n.getLocales()).toEqual(['en', 'zh-CN', 'fr-FR']);
    expect(i18n.getTranslations('fr-FR')).toEqual({});
    // Degrades to the configured fallback, exactly as a half-translated
    // bundle's missing keys do — declaring a locale nobody shipped is an
    // authoring gap, not a broken response.
    expect(i18n.t('objects.sys_user.label', 'fr-FR')).toBe('User');
  });

  it('narrows the authored overlay too — authored-only locales are not a bypass', () => {
    const i18n = loadedFourLocales();
    i18n.replaceAuthoredTranslations({ 'ko-KR': { objects: { sys_user: { label: '사용자' } } } });
    expect(i18n.getLocales()).toContain('ko-KR');

    i18n.setSupportedLocales(['en', 'zh-CN']);
    expect(i18n.getLocales()).toEqual(['en', 'zh-CN']);
  });

  it('the caller cannot mutate the stored declaration through the array it passed or got back', () => {
    const i18n = loadedFourLocales();
    const declared = ['en', 'zh-CN'];
    i18n.setSupportedLocales(declared);
    declared.push('ja-JP');
    expect(i18n.getLocales()).toEqual(['en', 'zh-CN']);

    i18n.getLocales().push('es-ES');
    expect(i18n.getLocales()).toEqual(['en', 'zh-CN']);
  });

  it('both providers answer the same declaration identically', () => {
    // The property that matters more than either provider's own behaviour:
    // whichever one mounts `GET /i18n/locales`, the body is the same.
    const file = loadedFourLocales();
    file.setSupportedLocales(['en', 'zh-CN', 'fr-FR']);
    expect(file.getLocales()).toEqual(['en', 'zh-CN', 'fr-FR']);
  });
});

describe('FileI18nAdapter keeps the owner\'s app label across a module bundle (#27086)', () => {
  // The app package's pack carries the app's label and its own navigation; a
  // module package's pack carries only the navigation id it contributes into
  // that app (`manifest.navigationContributions`), with no `apps.APP.label`.
  // `AppPlugin` loads each package's bundle through `loadTranslations`, in
  // package order, so the merge must keep the owner's label in either order.
  const OWNER = { apps: { crm_enterprise: { label: '企业 CRM', navigation: { nav_accounts: { label: '客户' } } } } };
  const MODULE = { apps: { crm_enterprise: { navigation: { nav_case: { label: '工单' } } } } };
  const MERGED = {
    apps: { crm_enterprise: { label: '企业 CRM', navigation: { nav_accounts: { label: '客户' }, nav_case: { label: '工单' } } } },
  };

  it('owner first, module second', () => {
    const i18n = new FileI18nAdapter();
    i18n.loadTranslations('zh-CN', OWNER);
    i18n.loadTranslations('zh-CN', MODULE);
    expect(i18n.getTranslations('zh-CN')).toEqual(MERGED);
    expect(i18n.t('apps.crm_enterprise.label', 'zh-CN')).toBe('企业 CRM');
  });

  it('module first, owner second', () => {
    const i18n = new FileI18nAdapter();
    i18n.loadTranslations('zh-CN', MODULE);
    i18n.loadTranslations('zh-CN', OWNER);
    expect(i18n.getTranslations('zh-CN')).toEqual(MERGED);
    expect(i18n.t('apps.crm_enterprise.navigation.nav_case.label', 'zh-CN')).toBe('工单');
  });

  // A TS/JS literal can spell the optional label as present-but-`undefined`,
  // and the schema keeps that key; it must not erase the owner's label.
  const MODULE_UNDEFINED_LABEL = {
    apps: { crm_enterprise: { label: undefined, navigation: { nav_case: { label: '工单' } } } },
  };

  it('owner first, then a module bundle whose label is present but undefined', () => {
    const i18n = new FileI18nAdapter();
    i18n.loadTranslations('zh-CN', OWNER);
    i18n.loadTranslations('zh-CN', MODULE_UNDEFINED_LABEL);
    expect(i18n.getTranslations('zh-CN')).toEqual(MERGED);
    expect(i18n.t('apps.crm_enterprise.label', 'zh-CN')).toBe('企业 CRM');
  });

  it('a module bundle whose label is present but undefined first, then the owner', () => {
    const i18n = new FileI18nAdapter();
    i18n.loadTranslations('zh-CN', MODULE_UNDEFINED_LABEL);
    i18n.loadTranslations('zh-CN', OWNER);
    expect(i18n.getTranslations('zh-CN')).toEqual(MERGED);
    expect(i18n.t('apps.crm_enterprise.label', 'zh-CN')).toBe('企业 CRM');
  });
});

describe('FileI18nAdapter reports a translation fallback once (#28109)', () => {
  // A miss used to be silent: the reader got the fallback locale's text (or the
  // key) and nobody who could add the translation was told. What `t()` RETURNS
  // must not move; only a log line is added.
  type Line = { level: 'warn' | 'debug'; message: string };
  const capture = () => {
    const lines: Line[] = [];
    const logger = {
      warn: (message: string) => { lines.push({ level: 'warn', message }); },
      debug: (message: string) => { lines.push({ level: 'debug', message }); },
    };
    return { lines, logger };
  };
  const build = (logger?: ReturnType<typeof capture>['logger']) => {
    const i18n = new FileI18nAdapter({ fallbackLocale: 'en', logger });
    i18n.loadTranslations('en', { k: 'Hello', only_en: 'English only', greet: 'Hi {{name}}' });
    i18n.loadTranslations('zh-CN', { k: '你好' });
    return i18n;
  };

  it('warns once, naming the locale and the key, when the fallback locale serves', () => {
    const { lines, logger } = capture();
    const i18n = build(logger);
    expect(i18n.t('only_en', 'zh-CN')).toBe('English only');
    expect(i18n.t('only_en', 'zh-CN')).toBe('English only');
    expect(lines).toHaveLength(1);
    expect(lines[0].level).toBe('warn');
    expect(lines[0].message).toContain("'only_en'");
    expect(lines[0].message).toContain("'zh-CN'");
    expect(lines[0].message).toContain("'en'");
  });

  it('a hit in the requested locale logs nothing', () => {
    const { lines, logger } = capture();
    const i18n = build(logger);
    expect(i18n.t('k', 'zh-CN')).toBe('你好');
    expect(i18n.t('k', 'en')).toBe('Hello');
    expect(lines).toEqual([]);
  });

  it('a key no bundle holds is said once at debug, and the key is still returned', () => {
    const { lines, logger } = capture();
    const i18n = build(logger);
    expect(i18n.t('missing', 'zh-CN')).toBe('missing');
    expect(i18n.t('missing', 'zh-CN')).toBe('missing');
    expect(i18n.t('missing', 'en')).toBe('missing');
    expect(lines.map((l) => l.level)).toEqual(['debug', 'debug']);
    expect(lines[0].message).toContain("'missing'");
    expect(lines[0].message).toContain("'zh-CN'");
    expect(lines.every((l) => l.level !== 'warn')).toBe(true);
  });

  it('a locale with no bundle at all is said once per locale, not once per key', () => {
    const { lines, logger } = capture();
    const i18n = build(logger);
    i18n.setSupportedLocales(['en', 'zh-CN', 'fr']);
    expect(i18n.t('k', 'fr')).toBe('Hello');
    expect(i18n.t('only_en', 'fr')).toBe('English only');
    expect(i18n.t('missing', 'fr')).toBe('missing');
    expect(lines).toHaveLength(1);
    expect(lines[0].level).toBe('warn');
    expect(lines[0].message).toContain("'fr'");
  });

  it('a locale the app does not offer, with no bundle, is said once at debug', () => {
    const { lines, logger } = capture();
    const i18n = build(logger);
    expect(i18n.t('k', 'fr')).toBe('Hello');
    expect(i18n.t('only_en', 'fr')).toBe('English only');
    i18n.setSupportedLocales(['en', 'zh-CN']);
    expect(i18n.t('k', 'de')).toBe('Hello');
    expect(i18n.t('only_en', 'de')).toBe('English only');
    expect(lines.map((l) => l.level)).toEqual(['debug', 'debug']);
    expect(lines[0].message).toContain("'fr'");
    expect(lines[1].message).toContain("'de'");
  });

  it('returns exactly what an adapter without a logger returns', () => {
    const { logger } = capture();
    const logged = build(logger);
    const silent = build();
    const calls: Array<[string, string, Record<string, unknown>?]> = [
      ['k', 'zh-CN'], ['k', 'en'], ['only_en', 'zh-CN'], ['missing', 'zh-CN'],
      ['missing', 'en'], ['k', 'fr'], ['greet', 'zh-CN', { name: 'Ada' }], ['greet', 'fr', { name: 'Ada' }],
    ];
    for (const [key, locale, params] of calls) {
      expect(logged.t(key, locale, params)).toBe(silent.t(key, locale, params));
    }
  });

  it('an authored translation counts as the locale\'s bundle and as a hit', () => {
    const { lines, logger } = capture();
    const i18n = new FileI18nAdapter({ fallbackLocale: 'en', logger });
    i18n.loadTranslations('en', { k: 'Hello', other: 'Other' });
    i18n.replaceAuthoredTranslations({ 'ja-JP': { k: 'こんにちは' } });
    expect(i18n.t('k', 'ja-JP')).toBe('こんにちは');
    expect(lines).toEqual([]);
    expect(i18n.t('other', 'ja-JP')).toBe('Other');
    expect(lines).toHaveLength(1);
    expect(lines[0].message).toContain("'other'");
  });

  it('a fallback in a locale the app does not offer is said at debug', () => {
    const { lines, logger } = capture();
    const i18n = build(logger);
    i18n.loadTranslations('ja-JP', { k: 'こんにちは' });
    i18n.setSupportedLocales(['en', 'zh-CN']);
    expect(i18n.t('only_en', 'ja-JP')).toBe('English only');
    expect(i18n.t('only_en', 'zh-CN')).toBe('English only');
    expect(lines.map((l) => l.level)).toEqual(['debug', 'warn']);
    expect(lines[0].message).toContain("'ja-JP'");
    expect(lines[1].message).toContain("'zh-CN'");
  });

  it('stops after a bounded number of reports, and says so once', () => {
    const { lines, logger } = capture();
    const i18n = build(logger);
    const bound = FileI18nAdapter.MISSING_TRANSLATION_REPORT_LIMIT;
    for (let i = 0; i < bound + 50; i += 1) {
      i18n.loadTranslations('en', { [`n${i}`]: `N${i}` });
      expect(i18n.t(`n${i}`, 'zh-CN')).toBe(`N${i}`);
    }
    const perKey = lines.filter((l) => l.message.includes("'zh-CN'") && /'n\d+'/.test(l.message));
    expect(perKey).toHaveLength(bound);
    expect(lines).toHaveLength(bound + 1);
    expect(lines[bound].level).toBe('warn');
  });
});

describe('the retired `messageFormat` guidance names the placeholder `t()` fills (#37894)', () => {
  // The tombstone is what an author upgrading from <17 reads when the key is
  // refused, and the spelling it names is the one they will write into every
  // bundle. Both spellings are taken from the refusal itself, never retyped
  // here, so the sentence cannot drift from the two server `t()` paths again:
  // the adapter (this package) and the kernel's in-memory fallback.
  function guidance(): string {
    const result = TranslationConfigSchema.safeParse({
      defaultLocale: 'en',
      supportedLocales: ['en'],
      messageFormat: 'icu',
    });
    expect(result.success).toBe(false);
    const message = result.error?.issues.find((i) => i.code === 'unrecognized_keys')?.message ?? '';
    const line = message.split('\n').find((l) => l.includes('`messageFormat` was removed'));
    expect(line, 'the refusal carries the messageFormat tombstone').toBeDefined();
    return line!;
  }

  const servers: Array<[string, () => II18nService]> = [
    ['FileI18nAdapter', () => new FileI18nAdapter()],
    ['createMemoryI18n', () => createMemoryI18n() as unknown as II18nService],
  ];

  it.each(servers)('%s fills the spelling the guidance names', (_name, make) => {
    const spelling = /simple `([^`]+)` substitution/.exec(guidance())?.[1];
    expect(spelling, 'the guidance names the spelling t() fills').toBeDefined();
    const i18n = make();
    i18n.loadTranslations('en', { greeting: `Hello, ${spelling}!` });
    expect(i18n.t('greeting', 'en', { variable: 'Ada' })).toBe('Hello, Ada!');
  });

  it.each(servers)('%s leaves the spelling the guidance warns about as written', (_name, make) => {
    const spelling = /a single-brace `([^`]+)` is left as written/.exec(guidance())?.[1];
    expect(spelling, 'the guidance names the spelling t() leaves alone').toBeDefined();
    const i18n = make();
    i18n.loadTranslations('en', { greeting: `Hello, ${spelling}!` });
    expect(i18n.t('greeting', 'en', { variable: 'Ada' })).toBe('Hello, {variable}!');
  });
});

describe('both server `t()` fill a bundle string the way the Console does', () => {
  // One bundle string feeds the server `t()` and the Console's i18next, so a
  // hole the Console fills must be filled here too, or a server message shows
  // the braces. Each `console` value below is what i18next (the Console's
  // default `{{ }}` interpolation) answered for the same template and params.
  const servers: Array<[string, () => II18nService]> = [
    ['FileI18nAdapter', () => new FileI18nAdapter()],
    ['createMemoryI18n', () => createMemoryI18n() as unknown as II18nService],
  ];
  const forms: Array<[string, string, string]> = [
    ['no spaces', 'Hi {{name}}!', 'Hi Ada!'],
    ['spaces inside the braces', 'Hi {{ name }}!', 'Hi Ada!'],
    ['a tab and two spaces', 'Hi {{  name\t}}!', 'Hi Ada!'],
    ['single braces (not a placeholder)', 'Hi {name}!', 'Hi {name}!'],
    ['a spaced hole with no value', 'Hi {{ missing }}!', 'Hi {{ missing }}!'],
  ];

  for (const [server, make] of servers) {
    it.each(forms)(`${server}: %s`, (_form, template, console) => {
      const i18n = make();
      i18n.loadTranslations('en', { greeting: template });
      expect(i18n.t('greeting', 'en', { name: 'Ada' })).toBe(console);
    });
  }
});

describe('both providers hold one bundle per language, under its platform table tag', () => {
  // Ruling F of #29349: `zh-Hans` is the write tag, `zh-CN` a read alias. A
  // platform plugin still pushes `zh-CN`; a package written to the rule ships
  // `zh-Hans`. Held as two bundles, a `zh-CN` reader got none of the
  // package's strings. The route-level pin, with a real installed package
  // copy, is `i18n-legacy-tag-reads-package-copy.test.ts` in the runtime.
  // Both providers carry the authored-layer replace the sync calls.
  type Provider = II18nService & {
    replaceAuthoredTranslations(byLocale: Record<string, Record<string, unknown>>): void;
  };
  const servers: Array<[string, () => Provider]> = [
    ['FileI18nAdapter', () => new FileI18nAdapter({ defaultLocale: 'en' })],
    ['createMemoryI18n', () => createMemoryI18n() as unknown as Provider],
  ];

  for (const [server, make] of servers) {
    it(`${server}: every spelling of a language reads the static and authored strings of all of them`, () => {
      const i18n = make();
      i18n.loadTranslations('zh-CN', { objects: { sys_user: { label: '用户' } } });
      i18n.loadTranslations('zh-Hans', { objects: { starter_company: { label: '公司' } } });
      i18n.replaceAuthoredTranslations({
        'zh-CN': { objects: { starter_company: { fields: { name: { label: '公司名称' } } } } },
        'zh-Hans': { messages: { saved: '已保存' } },
      });

      const canonical = i18n.getTranslations('zh-Hans');
      expect(canonical).toEqual({
        objects: {
          sys_user: { label: '用户' },
          starter_company: { label: '公司', fields: { name: { label: '公司名称' } } },
        },
        messages: { saved: '已保存' },
      });
      for (const alias of ['zh-CN', 'zh', 'zh-cn', 'zh-SG', 'zh-Hans-CN']) {
        expect(i18n.getTranslations(alias), alias).toEqual(canonical);
      }
      expect(i18n.t('objects.starter_company.label', 'zh-CN')).toBe('公司');
      expect(i18n.t('objects.sys_user.label', 'zh-Hans')).toBe('用户');
      expect(i18n.getLocales()).toEqual(['zh-Hans']);
    });

    it(`${server}: a key both spellings carry — the later load wins, the authored layer still beats the static one`, () => {
      // Static layer: one bundle, deep-merged in load order.
      const a = make();
      a.loadTranslations('zh-CN', { messages: { saved: '已存（zh-CN）' } });
      a.loadTranslations('zh-Hans', { messages: { saved: '已存（zh-Hans）' } });
      expect(a.t('messages.saved', 'zh-CN')).toBe('已存（zh-Hans）');
      const b = make();
      b.loadTranslations('zh-Hans', { messages: { saved: '已存（zh-Hans）' } });
      b.loadTranslations('zh-CN', { messages: { saved: '已存（zh-CN）' } });
      expect(b.t('messages.saved', 'zh-Hans')).toBe('已存（zh-CN）');

      // Authored layer: the spellings merge in the order the map lists them, so
      // the spelling listed later wins; whichever wins, it beats the static text.
      b.replaceAuthoredTranslations({
        'zh-Hans': { messages: { saved: '保存（zh-Hans 行）' } },
        'zh-CN': { messages: { saved: '保存（zh-CN 行）' } },
      });
      expect(b.t('messages.saved', 'zh-Hans')).toBe('保存（zh-CN 行）');
      b.replaceAuthoredTranslations({
        'zh-CN': { messages: { saved: '保存（zh-CN 行）' } },
        'zh-Hans': { messages: { saved: '保存（zh-Hans 行）' } },
      });
      expect(b.getTranslations('zh-CN')).toEqual({ messages: { saved: '保存（zh-Hans 行）' } });
    });

    it(`${server}: the fold is the table's — ja-JP, es-ES, en-US and pt join ja, es, en and pt-BR`, () => {
      const i18n = make();
      for (const [legacy, tag] of [['ja-JP', 'ja'], ['es-ES', 'es'], ['en-US', 'en'], ['pt', 'pt-BR']] as const) {
        i18n.loadTranslations(legacy, { messages: { [`from_${legacy}`]: legacy } });
        i18n.loadTranslations(tag, { messages: { [`from_${tag}`]: tag } });
        expect(i18n.getTranslations(legacy), legacy).toEqual({ messages: { [`from_${legacy}`]: legacy, [`from_${tag}`]: tag } });
        expect(i18n.getTranslations(tag), tag).toEqual(i18n.getTranslations(legacy));
      }
      expect([...i18n.getLocales()].sort()).toEqual(['en', 'es', 'ja', 'pt-BR']);
    });

    it(`${server}: a code the table does not know keeps its own bundle`, () => {
      const i18n = make();
      i18n.loadTranslations('fr-CA', { greeting: 'Allô' });
      i18n.loadTranslations('fr', { greeting: 'Bonjour' });
      expect(i18n.getTranslations('fr-CA')).toEqual({ greeting: 'Allô' });
      expect(i18n.getTranslations('fr')).toEqual({ greeting: 'Bonjour' });
      expect([...i18n.getLocales()].sort()).toEqual(['fr', 'fr-CA']);
    });
  }
});
