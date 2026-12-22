// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#42617 — Setup reads the access vocabulary from the served
 * catalog, and cannot drift from it: every id Setup reads is in every locale
 * table the server serves, with the holes Setup fills, and Setup's English
 * fallback is the server's English entry, word for word.
 */

import { describe, expect, it } from 'vitest';
import {
  ACCESS_WORD_FALLBACK,
  ACCESS_WORD_IDS,
  fillAccessWord,
  readAccessWords,
  type AccessWordKey,
} from './accessVocabularyWords.js';
import { i18nWithServedMessages, loadServedVocabulary } from './accessVocabularyServed.test-support.js';

const holes = (text: string) => [...text.matchAll(/\{\{\s*(\w+)\s*\}\}/g)].map((m) => m[1]).sort();
const KEYS = Object.keys(ACCESS_WORD_IDS) as AccessWordKey[];

describe('[#42617] Setup\'s access words are the served catalog\'s', () => {
  it('every id Setup reads is in every served locale, with the holes of its English entry', async () => {
    const tables = await loadServedVocabulary();
    // The server's 11 locales (en + 10), read from its module, not counted here.
    expect(Object.keys(tables).length).toBeGreaterThan(2);
    expect(tables).toHaveProperty('enAccessVocabularyMessages');
    expect(tables).toHaveProperty('zhCNAccessVocabularyMessages');
    for (const [name, table] of Object.entries(tables)) {
      for (const key of KEYS) {
        const id = ACCESS_WORD_IDS[key];
        expect(typeof table[id], `${name}.${id}`).toBe('string');
        expect(holes(table[id]!), `${name}.${id}`).toEqual(holes(ACCESS_WORD_FALLBACK[key]));
      }
    }
  });

  it('the English fallback is the server\'s English entry, word for word', async () => {
    const { enAccessVocabularyMessages: en } = await loadServedVocabulary();
    for (const key of KEYS) expect(ACCESS_WORD_FALLBACK[key], key).toBe(en![ACCESS_WORD_IDS[key]]);
  });

  it('reads the loaded bundle in zh and en; with no bundle, the English fallback', async () => {
    const tables = await loadServedVocabulary();
    const zh = readAccessWords(i18nWithServedMessages('zh-CN', tables.zhCNAccessVocabularyMessages));
    expect(zh['obj.allowRead']).toBe('读取');
    expect(zh['scope.unit_and_below']).toBe('本部门及下级');
    expect(zh['apps.default_on']).toBe('显示，并在首次登录时打开');
    expect(zh['value.public_read']).toBe('所有人可查看');
    expect(zh['obj.manageRecycleBin']).toBe('管理回收站');
    expect(fillAccessWord(zh['cell.system'], { name: 'export_all' })).toBe('系统功能「export_all」');

    const en = readAccessWords(i18nWithServedMessages('en', tables.enAccessVocabularyMessages));
    expect(en['obj.allowRead']).toBe('Read');
    expect(en['obj.viewAllFields']).toBe('View all fields');

    // A zh console whose bundle has not loaded (or a server without the vocabulary).
    const missing = readAccessWords(i18nWithServedMessages('zh-CN'));
    expect(missing).toEqual(ACCESS_WORD_FALLBACK);
    expect(readAccessWords(null)).toEqual(ACCESS_WORD_FALLBACK);
  });

  it('a hole with no value stays as written', () => {
    expect(fillAccessWord('{{object}} × {{operation}}', { object: '商机' })).toBe('商机 × {{operation}}');
  });
});
