// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#42617] The access vocabulary is one catalog in every locale: each locale
 * carries exactly the English ids, each entry the same `{{holes}}` as its
 * English one, and the words reach the served bundle's `messages` group.
 */

import { describe, expect, it } from 'vitest';
import { CUSTOM_SHARING_MODELS } from '@objectstack/spec/data';
import { accessValueParam } from '../access-adjustment-cell-words.js';
import * as vocabulary from './access-vocabulary.js';
import { enAccessVocabularyMessages as EN } from './access-vocabulary.js';
import { SecurityTranslations } from './index.js';

const holes = (text: string): string[] => [...text.matchAll(/\{\{(\w+)\}\}/g)].map((m) => m[1]!).sort();
const tables = Object.entries(vocabulary).filter(([name]) => name.endsWith('AccessVocabularyMessages')) as Array<[string, Record<string, string>]>;

describe('[#42617] the access vocabulary', () => {
  it('has a table for each of the bundle\'s eleven locales, and every table is in the served messages group', () => {
    expect(tables).toHaveLength(11);
    expect(Object.keys(SecurityTranslations)).toHaveLength(11);
    for (const [locale, data] of Object.entries(SecurityTranslations)) {
      const messages = (data as { messages: Record<string, string> }).messages;
      const table = tables.find(([, t]) => Object.entries(t).every(([id, text]) => messages[id] === text));
      expect(table, locale).toBeDefined();
    }
  });

  it('every locale carries exactly the English ids, each with the English entry\'s holes and a non-empty text', () => {
    const ids = Object.keys(EN).sort();
    for (const [name, table] of tables) {
      expect(Object.keys(table).sort(), name).toEqual(ids);
      for (const id of ids) {
        expect(table[id]!.trim(), `${name} ${id}`).not.toBe('');
        expect(holes(table[id]!), `${name} ${id}`).toEqual(holes(EN[id as keyof typeof EN]));
      }
    }
  });

  it('every value of a default visibility has a word of its own', () => {
    const keys = CUSTOM_SHARING_MODELS.map((value) =>
      (accessValueParam({ type: 'object_extension', cell: 'sharingModel' } as Parameters<typeof accessValueParam>[0], value) as { key?: string }).key);
    expect(keys.every((key) => key?.startsWith('messages.securityAccessVisibility')), JSON.stringify(keys)).toBe(true);
    expect(new Set(keys).size).toBe(CUSTOM_SHARING_MODELS.length);
  });

  it('en and zh-CN are Setup\'s words', () => {
    expect([EN.securityAccessOperationAllowCreate, EN.securityAccessValueNotAllowed, EN.securityAccessVisibilityPrivate, EN.securityAccessValueScopeOrg])
      .toEqual(['Create', 'Not allowed', 'Only the owner', 'Whole organization']);
    const zh = vocabulary.zhCNAccessVocabularyMessages;
    expect([zh.securityAccessOperationAllowCreate, zh.securityAccessValueNotAllowed, zh.securityAccessVisibilityPrivate, zh.securityAccessValueScopeOrg, zh.securityAccessCellSystemPermission])
      .toEqual(['创建', '不允许', '仅负责人', '全组织', '系统功能「{{name}}」']);
  });
});
