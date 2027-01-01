// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#47514] The one answer to "which translations, in which language" that every
 * server-side reader of a label or a sentence asks: in a project that declares
 * `en` (or `en` and `zh-Hans`), a German or a Traditional Chinese reader gets
 * the PLATFORM's text in their language, and the project's own items stay in
 * the languages the project declares (#43800).
 */

import { describe, it, expect } from 'vitest';
import { translateObject } from '@objectstack/spec/system';
import type { ResolveShareLinkResult } from '@objectstack/spec/contracts';
import {
  readerLocale, readerLocaleAmong, readerText, readerTextLocale, readerTranslation, readerTranslationTables,
} from './reader-translation.js';
import { buildShareLinkResolveAnswer } from './share-link-resolve-answer.js';

const PLATFORM = 'com.objectstack.identity';
const PROJECT = 'com.example.shop';

const user = (label: string, active: string) => ({
  objects: { sys_user: { label, fields: { status: { label: active, options: { active } } } } },
  messages: { greeting: `[${label}]` },
});
const PACKS: Record<string, Record<string, unknown>> = {
  en: user('User', 'Active'),
  'zh-CN': user('用户', '有效'),
  'zh-Hant': user('使用者', '有效中'),
  de: user('Benutzer', 'Aktiv'),
};

/** The served service: `t()` reads the language asked for, then `en`, then echoes the key. */
function service(declared: string[], own: Record<string, Record<string, unknown>> = {}) {
  const dig = (data: unknown, key: string) =>
    key.split('.').reduce<unknown>((node, part) => (node && typeof node === 'object' ? (node as Record<string, unknown>)[part] : undefined), data);
  const held = (code: string) => ({ ...PACKS[code], ...own[code] });
  const alias = (code: string) => (code === 'zh-Hans' ? 'zh-CN' : code);
  return {
    t: (key: string, locale: string, params?: Record<string, unknown>) => {
      const hit = dig(held(alias(locale)), key) ?? dig(held('en'), key);
      return typeof hit === 'string' ? hit + (params ? JSON.stringify(params) : '') : key;
    },
    getLocales: () => declared,
    getTranslations: (code: string) => held(alias(code)),
    getFallbackLocale: () => 'en',
    getDefaultLocale: () => 'en',
    getPackageSourceLocale: (id: string) => (id === PROJECT ? 'en' : undefined),
  };
}

const CASES = [
  ['A: declares en, reads German', ['en'], 'de', 'Benutzer', 'Aktiv'],
  ['A: declares en, reads Austrian German', ['en'], 'de-AT', 'Benutzer', 'Aktiv'],
  ['B: declares en and zh-Hans, reads Traditional Chinese', ['en', 'zh-Hans'], 'zh-Hant', '使用者', '有效中'],
  ['B: declares en and zh-Hans, reads zh-TW', ['en', 'zh-Hans'], 'zh-TW', '使用者', '有效中'],
  ['CONTROL: declares en and zh-Hans, reads zh-CN', ['en', 'zh-Hans'], 'zh-CN', '用户', '有效'],
  ['CONTROL: declares en, reads Thai, which no pack holds', ['en'], 'th', 'User', 'Active'],
] as const;

const labelOf = (i18n: ReturnType<typeof service>, requested: string, owner: string) => {
  const { bundle, options } = readerTranslation(i18n, requested)!.forItem(owner);
  return translateObject({ name: 'sys_user', label: 'User' }, bundle, options).label;
};

describe('[#47514] the platform\'s text in a language the project did not declare', () => {
  it.each(CASES)('%s', (_name, declared, requested, label) => {
    const i18n = service([...declared]);
    expect(labelOf(i18n, requested, PLATFORM)).toBe(label);
    expect(readerText(i18n, 'messages.greeting', requested)).toBe(`[${label}]`);
  });

  it('a package that declares `i18n` is read in its declared languages alone', () => {
    expect(labelOf(service(['en']), 'de', PROJECT)).toBe('User');
    expect(labelOf(service(['en', 'zh-Hans']), 'zh-Hant', PROJECT)).toBe('用户');
    expect(readerTextLocale(service(['en']), 'objects.sys_user.label', 'de', PROJECT)).toBe('de');
    expect(readerTextLocale(service(['en', 'zh-Hans']), 'objects.sys_user.label', 'zh-Hant', PROJECT)).toBe('zh-Hans');
  });

  it('a sentence the project wrote in Simplified alone still reaches a Traditional reader, not the English fallback', () => {
    const i18n = service(['en', 'zh-Hans'], { en: { own: { hello: 'Hello' } }, 'zh-CN': { own: { hello: '你好' } } });
    expect(readerText(i18n, 'own.hello', 'zh-Hant')).toBe('你好');
    expect(readerText(i18n, 'own.hello', 'de')).toBe('Hello');
  });
});

describe('a project that declares a regional spelling the platform table does not list', () => {
  it.each([
    [['en-GB'], 'en'],
    [['en-GB'], 'en-US'],
    [['en', 'de-DE'], 'de'],
    [['en', 'fr-FR'], 'fr'],
    [['en', 'ko-KR'], 'ko'],
  ])('declares %j, read in %s: its own wording comes before the platform\'s, which answers where it has none', (declared, requested) => {
    const regional = declared[declared.length - 1];
    const base = service(declared, {
      en: { messages: { greeting: 'platform', other: 'platform' } },
      [requested]: { messages: { greeting: 'platform', other: `platform ${requested}` } },
      [regional]: { messages: { greeting: 'project' } },
    });
    expect(readerText(base, 'messages.greeting', requested)).toBe('project');
    expect(readerText(base, 'messages.other', requested)).toBe(requested === 'en-US' ? 'platform' : `platform ${requested}`);
  });
});

describe('[#47593] the names of a project that declares such a spelling', () => {
  const names = (object: string, status: string, active: string, blocked: string) => ({
    objects: { sys_user: { label: object, fields: { status: { label: status, options: { active, blocked } } } } },
  });
  const PLATFORM_NAMES: Record<string, Record<string, unknown>> = {
    en: names('User', 'Status', 'Active', 'Blocked'),
    de: names('Benutzer', 'Zustand', 'Aktiv', 'Gesperrt'),
    fr: names('Utilisateur', 'Statut', 'Actif', 'Bloqué'),
    ko: names('사용자', '상태', '활성', '차단'),
    'zh-CN': names('用户', '状态', '有效', '已停用'),
    'zh-Hant': names('使用者', '狀態', '有效中', '已封鎖'),
  };
  /** The object, one field and one option renamed; the other option is named by nobody, or left empty. */
  const RENAMED = { objects: { sys_user: { label: 'Own user', fields: { status: { label: 'Own status', options: { active: 'Own active', blocked: '' } } } } } };
  const SERVED = {
    name: 'sys_user', label: 'User',
    fields: { status: { name: 'status', type: 'select', label: 'Status', options: [{ value: 'active', label: 'Active' }, { value: 'blocked', label: 'Blocked' }] } },
  };
  const namesOf = (i18n: ReturnType<typeof service>, requested: string, owner: string) => {
    const { bundle, options } = readerTranslation(i18n, requested)!.forItem(owner);
    const doc: any = translateObject(SERVED as any, bundle, options);
    return [doc.label, doc.fields.status.label, ...doc.fields.status.options.map((o: any) => o.label)];
  };
  const OWN = ['Own user', 'Own status', 'Own active'];

  it.each([
    [['en', 'de-DE'], 'de-DE', 'de', [...OWN, 'Gesperrt']],
    [['en', 'de-DE'], 'de-DE', 'de-DE', [...OWN, 'Gesperrt']],
    [['en', 'de-DE'], 'de-DE', 'de-AT', [...OWN, 'Gesperrt']],
    [['en', 'de', 'de-DE'], 'de-DE', 'de-DE', [...OWN, 'Gesperrt']],
    [['en', 'de', 'de-DE'], 'de-DE', 'de', ['Benutzer', 'Zustand', 'Aktiv', 'Gesperrt']],
    [['en-GB'], 'en-GB', 'en', [...OWN, 'Blocked']],
    [['en', 'fr-FR'], 'fr-FR', 'fr', [...OWN, 'Bloqué']],
    [['en', 'ko-KR'], 'ko-KR', 'ko', [...OWN, '차단']],
    [['en', 'zh-Hant-US'], 'zh-Hant-US', 'zh-Hant', [...OWN, '已封鎖']],
    [['en', 'zh-Hant-US'], 'zh-Hant-US', 'zh-Hans', ['用户', '状态', '有效', '已停用']],
  ])('declares %j, renames in %s, read in %s: its names first, the platform\'s for the rest', (declared, regional, requested, said) => {
    const i18n = service(declared, { ...PLATFORM_NAMES, [regional]: RENAMED });
    const before = structuredClone([PLATFORM_NAMES, RENAMED]);
    expect(namesOf(i18n, requested, PLATFORM)).toEqual(said);
    expect([PLATFORM_NAMES, RENAMED]).toEqual(before);
  });

  it('CONTROL: a package that declares `i18n` is read in the declared languages alone', () => {
    const i18n = service(['en', 'de-DE'], { ...PLATFORM_NAMES, 'de-DE': RENAMED });
    expect(namesOf(i18n, 'de', PROJECT)).toEqual([...OWN, 'Blocked']);
  });
});

describe('readerLocale', () => {
  it('answers the declared language a tag names, and keeps a tag that names another', () => {
    expect(readerLocale(service(['en', 'zh-Hans']), 'en-US')).toBe('en');
    expect(readerLocale(service(['en', 'zh-Hans']), 'zh')).toBe('zh-Hans');
    expect(readerLocale(service(['en', 'zh-Hans']), 'zh-Hant')).toBe('zh-Hant');
    expect(readerLocale(service(['en']), 'de')).toBe('de');
  });

  it('keeps the tag with nothing to match against', () => {
    expect(readerLocale(undefined, 'en-US')).toBe('en-US');
    expect(readerLocale({ getLocales: () => { throw new Error('down'); } }, 'en-US')).toBe('en-US');
    expect(readerLocaleAmong('en', 'en-US')).toBe('en-US');
    expect(readerLocaleAmong([null, '', 'en'], 'en-US')).toBe('en');
  });
});

describe('a service that cannot answer', () => {
  it('with no `t()` the key comes back, as a miss does', () => {
    expect(readerText({ getLocales: () => ['en'] }, 'messages.greeting', 'de')).toBe('messages.greeting');
    expect(readerText(undefined, 'messages.greeting', 'de')).toBe('messages.greeting');
  });

  it('parameters reach `t()`, and a service that throws on its translations is asked in the declared language', () => {
    const i18n = { ...service(['en', 'zh-Hans']), getTranslations: () => { throw new Error('down'); } };
    expect(readerText(i18n, 'messages.greeting', 'zh-Hant', { a: 1 })).toBe('[用户]{"a":1}');
  });

  it('no translations to hand over: no reader; no language reported: no table; a throw is the caller\'s', () => {
    expect(readerTranslation({ getLocales: () => ['en'] }, 'de')).toBeUndefined();
    expect(readerTranslationTables({ ...service([]) }, 'de')).toBeUndefined();
    expect(() => readerTranslation({ ...service(['en']), getTranslations: () => { throw new Error('down'); } }, 'de')).toThrow('down');
  });
});

describe('[#47514] the share page names a platform object in its reader\'s language', () => {
  const RESOLVED = {
    link: { id: 'shl_1', token: 'tok', object_name: 'sys_user', record_id: 'u1', permission: 'view', audience: 'public' },
    redactFields: [],
  } as unknown as ResolveShareLinkResult;
  const schema = (owner: string) => ({
    name: 'sys_user', label: 'User', _packageId: owner,
    fields: { id: { name: 'id', type: 'text' }, status: { name: 'status', label: 'Active', type: 'select', options: [{ value: 'active', label: 'Active' }] } },
  });
  const answer = (declared: readonly string[], acceptLanguage: string, owner = PLATFORM) =>
    buildShareLinkResolveAnswer({ id: 'u1', status: 'active' }, RESOLVED, schema(owner), { acceptLanguage, i18n: service([...declared]) });

  it.each(CASES)('%s', (_name, declared, requested, label) => {
    expect(answer(declared, requested).link.object_label).toBe(label);
  });

  it('CONTROL: an object of a package that declares `i18n` stays in its declared languages', () => {
    expect(answer(['en'], 'de', PROJECT).link.object_label).toBe('User');
    expect(answer(['en', 'zh-Hans'], 'zh-Hant', PROJECT).link.object_label).toBe('用户');
  });
});
