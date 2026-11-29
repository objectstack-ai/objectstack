// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

// The keyword leg's terms, without a database: the same rule as the libSQL
// store's, pinned with the same cases, and how each kind of term is matched.

import { describe, expect, it } from 'vitest';
import { isWordTerm, keywordTerms } from '../sql.js';

describe('knowledge-pgvector keywordTerms', () => {
  it('splits a query into terms at white space and punctuation, keeping a code whole', () => {
    // Latin-script and spaced terms: the terms they always had.
    expect(keywordTerms('What is the X-200 pump? v1.2, a/b; #tag (part 7731)')).toEqual([
      'What', 'is', 'the', 'X-200', 'pump', 'v1.2', 'a/b', 'tag', 'part', '7731',
    ]);
    expect(keywordTerms('出差 住宿')).toEqual(['出差', '住宿']);
    expect(keywordTerms('pump PUMP Pump')).toEqual(['pump']);
    expect(keywordTerms(Array.from({ length: 40 }, (_, i) => `w${i}`).join(' '))).toHaveLength(16);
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

  it('matches a piece by ILIKE and a figure or a code of three characters or more on the tsvector', () => {
    expect(keywordTerms('住宿费2000元以下').map((t) => [t, isWordTerm(t)])).toEqual([
      ['2000', true], ['住宿费', false], ['元以下', false], ['住宿', false], ['宿费', false], ['元以', false], ['以下', false],
    ]);
  });
});
