// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

// The keyword leg's sliding-window terms, the one copy: the cases the two
// knowledge adapters pin against their own copies, ported unchanged, so the
// three bodies are held to one answer until step 2 removes the adapters'.

import { describe, expect, it } from 'vitest';
import { KEYWORD_SEPARATORS, MAX_KEYWORD_TERMS, keywordTerms } from './keyword-terms.js';

describe('keywordTerms (sliding windows)', () => {
  it('splits a query into terms at white space and punctuation, keeping a code whole', () => {
    // Latin-script and spaced terms: the terms they always had.
    expect(keywordTerms('What is the X-200 pump? v1.2, a/b; #tag (part 7731)')).toEqual([
      'What', 'is', 'the', 'X-200', 'pump', 'v1.2', 'a/b', 'tag', 'part', '7731',
    ]);
    expect(keywordTerms('出差 住宿')).toEqual(['出差', '住宿']);
    expect(keywordTerms('pump PUMP Pump')).toEqual(['pump']);
    expect(keywordTerms(Array.from({ length: 40 }, (_, i) => `w${i}`).join(' '))).toHaveLength(MAX_KEYWORD_TERMS);
    expect(MAX_KEYWORD_TERMS).toBe(16);
    expect(keywordTerms('?! …')).toEqual([]);
  });

  it('cuts a run of Han, kana or Hangul into pieces of three characters and of two, keeping figures and codes whole', () => {
    // An unspaced question: its figure, then the pieces of three, then those of two, up to the cap.
    expect(keywordTerms('出差住宿费2000元以下需要审批吗')).toEqual([
      '2000', '出差住', '差住宿', '住宿费', '元以下', '以下需', '下需要', '需要审', '要审批', '审批吗',
      '出差', '差住', '住宿', '宿费', '元以', '以下',
    ]);
    expect(keywordTerms('X-200型号的保修期')).toEqual([
      'X-200', '型号的', '号的保', '的保修', '保修期', '型号', '号的', '的保', '保修', '修期',
    ]);
    // A run of two is one piece, kept with the pieces of three; a run of one is dropped; a repeat counts once.
    expect(keywordTerms('出差的住宿标准，「三十天」。出差')).toEqual([
      '出差的', '差的住', '的住宿', '住宿标', '宿标准', '三十天', '出差', '差的', '的住', '住宿', '宿标', '标准', '三十', '十天',
    ]);
    expect(keywordTerms('费 2000元')).toEqual(['2000']);
    // Katakana with its prolonged sound mark, which belongs to no script, and Hangul.
    expect(keywordTerms('コーヒー代')).toEqual(['コーヒ', 'ーヒー', 'ヒー代', 'コー', 'ーヒ', 'ヒー', 'ー代']);
    expect(keywordTerms('휴가는')).toEqual(['휴가는', '휴가', '가는']);
  });

  it('keeps 々, 〆 and 〇 inside a run, and still splits at 、 and 。', () => {
    // The three marks sit in the CJK symbols block, beside its punctuation.
    expect(keywordTerms('人々')).toEqual(['人々']);
    expect(keywordTerms('二〇二四年')).toEqual(['二〇二', '〇二四', '二四年', '二〇', '〇二', '二四', '四年']);
    expect(keywordTerms('〆切日')).toEqual(['〆切日', '〆切', '切日']);
    expect(keywordTerms('出差、住宿。审批')).toEqual(['出差', '住宿', '审批']);
  });

  it('splits at the punctuation of the CJK symbols block and at none of its letters or numbers', () => {
    // Derived from the runtime's own Unicode tables, not from a list: a member of
    // U+3000–303F separates terms exactly when it is neither a letter nor a number.
    const block = Array.from({ length: 0x40 }, (_, i) => String.fromCodePoint(0x3000 + i));
    const letterOrNumber = (c: string): boolean => /[\p{L}\p{N}]/u.test(c);
    const separates = (c: string): boolean => `a${c}b`.split(KEYWORD_SEPARATORS).length === 2;
    expect(block.filter(separates)).toEqual(block.filter((c) => !letterOrNumber(c)));
    const letters = block.filter(letterOrNumber);
    expect(letters).toEqual(expect.arrayContaining(['々', '〆', '〇', '〡', '〩', '〱', '〵', '〸', '〺', '〻', '〼']));
    // Each of them, three in a row, is a term or yields pieces: none is dropped as punctuation.
    for (const c of letters) expect(keywordTerms(c.repeat(3)).join('')).toContain(c);
    // The vertical iteration mark and the Hangzhou numerals are Han: they stay inside a run.
    expect(keywordTerms('人〻')).toEqual(['人〻']);
    expect(keywordTerms('第〢〣号')).toEqual(['第〢〣', '〢〣号', '第〢', '〢〣', '〣号']);
    // 、, 。 and the corner brackets still separate.
    expect(keywordTerms('出差、住宿。「审批」')).toEqual(['出差', '住宿', '审批']);
  });

  it('splits with the same class as the libSQL and PostgreSQL stores', () => {
    // Both stores' tests pin the same literal against their own classes: keep the three pins, and so the three classes, identical.
    expect(KEYWORD_SEPARATORS).toEqual(/[\s,;:!?()[\]{}<>"'`|\\=*~^$%&\u3000-\u3004\u3008-\u3020\u302a-\u3030\u3036\u3037\u303d-\u303f\uff01-\uff0f\uff1a-\uff20\uff3b-\uff40\uff5b-\uff65\u2018-\u201f\u2026]+/u);
  });
});
