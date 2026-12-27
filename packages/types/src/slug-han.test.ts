// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The name → identifier rule the Console and the server share. The dictionary
 * is the caller's, so a few readings stand in for it here; the two callers pin
 * the rule over the real one (`ui/packages/react/src/slugHan.test.ts`,
 * `service-datasource`'s `external-column-names-45293.test.ts`).
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { needsRomanizer, romanizeHan, romanizeHanByCharacter, slugify, SLUG_MAX_LENGTH, type PinyinFn } from './slug-han.js';

const READINGS: Record<string, string> = { 客: 'ke', 户: 'hu', 名: 'ming', 称: 'cheng', 绿: 'lv', 色: 'se' };
const pinyin = vi.fn<PinyinFn>((text) => [...text].map((char) => READINGS[char] ?? '?'));

const intl = Intl as unknown as { Segmenter?: unknown };
const { Segmenter } = intl;
afterEach(() => {
  intl.Segmenter = Segmenter;
  pinyin.mockClear();
});

describe('romanizeHan', () => {
  it('gives each Chinese word as one word, and leaves the rest where it was', () => {
    expect(slugify(romanizeHan('客户名称', pinyin))).toBe('kehu_mingcheng');
    expect(slugify(romanizeHan('客户ID 2', pinyin))).toBe('kehu_id_2');
  });

  it('asks the dictionary for toneless readings, one per character, with ü as v', () => {
    romanizeHan('绿色', pinyin);
    expect(pinyin).toHaveBeenCalledWith('绿色', { toneType: 'none', type: 'array', v: true });
  });

  it('spells by character where the runtime knows no words', () => {
    intl.Segmenter = undefined;
    expect(slugify(romanizeHan('客户名称', pinyin))).toBe('ke_hu_ming_cheng');
  });

  it('leaves Japanese and every other script alone, without asking the dictionary', () => {
    for (const text of ['顧客リスト', 'Имя', 'Order Date', '']) {
      expect(needsRomanizer(text)).toBe(false);
      expect(romanizeHan(text, pinyin)).toBe(text);
    }
    expect(pinyin).not.toHaveBeenCalled();
  });
});

describe('romanizeHanByCharacter', () => {
  it('gives each Chinese character as one word, and leaves the rest where it was', () => {
    expect(slugify(romanizeHanByCharacter('客户名称', pinyin))).toBe('ke_hu_ming_cheng');
    expect(slugify(romanizeHanByCharacter('客户ID 2', pinyin))).toBe('ke_hu_id_2');
  });

  it('asks the dictionary word by word, so a reading follows its neighbours', () => {
    romanizeHanByCharacter('绿色', pinyin);
    expect(pinyin.mock.calls).toEqual([['绿色', { toneType: 'none', type: 'array', v: true }]]);
  });

  it('answers the same where the runtime knows no words, and leaves other scripts alone', () => {
    intl.Segmenter = undefined;
    expect(slugify(romanizeHanByCharacter('客户名称', pinyin))).toBe('ke_hu_ming_cheng');
    expect(romanizeHanByCharacter('顧客リスト', pinyin)).toBe('顧客リスト');
    expect(romanizeHanByCharacter('Order Date', pinyin)).toBe('Order Date');
  });
});

describe('slugify', () => {
  it('spells a Latin name in snake_case, without its accents', () => {
    expect(slugify('  Tier-1 / Café  ')).toBe('tier_1_cafe');
    expect(slugify('2nd Line')).toBe('n_2nd_line');
  });

  it('answers nothing for a script it cannot spell', () => {
    expect(slugify('Имя')).toBe('');
    expect(slugify('%')).toBe('');
  });

  it('stops at its length, never on a separator', () => {
    const long = slugify('word '.repeat(30));
    expect(long.length).toBeLessThanOrEqual(SLUG_MAX_LENGTH);
    expect(long.endsWith('_')).toBe(false);
  });
});
