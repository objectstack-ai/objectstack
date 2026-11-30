// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

// The segmenter's rule, case by case: dictionary words for a Han run, the
// sliding windows of `@objectstack/core` for everything else, the layered
// words, the fallback and the refused purpose.

import { describe, expect, it } from 'vitest';
import { keywordTerms } from '@objectstack/core';
import type { SegmenterEntry } from '@objectstack/spec/contracts';
import { SegmenterService, createSegmenterService } from './segmenter-service.js';
import { isNotInstalled, type SegmenterLoad } from './jieba-loader.js';

const jieba = await createSegmenterService();
const failed: SegmenterLoad = { ok: false, reason: 'load_failed', error: 'Cannot find native binding' };
const windows = new SegmenterService(failed);

describe('SegmenterService — the dictionary segmenter loads here', () => {
  it('runs jieba in this workspace, so the cases below test the dictionary path', () => {
    expect(jieba.status()).toEqual({ engine: 'dictionary', segmenter: 'jieba', purposes: ['knowledge'] });
  });
});

describe('SegmenterService — a Han run', () => {
  it('cuts a question into words and drops stop words, figures kept whole', () => {
    expect(jieba.keywordTerms('出差住宿费2000元以下需要审批吗')).toEqual(['出差', '住宿费', '以下', '审批', '2000']);
    expect(jieba.keywordTerms('X-200型号的保修期')).toEqual(['型号', '保修期', 'X-200']);
  });

  it('keeps the platform words whole that jieba alone splits', () => {
    expect(jieba.keywordTerms('我在集团干了12年了，一年有几天年假？')).toEqual(['集团', '一年', '年假', '12']);
    expect(jieba.keywordTerms('涉密人员脱密期是多久')).toEqual(['涉密', '人员', '脱密期']);
    expect(jieba.keywordTerms('应急采购需要走什么流程')).toEqual(['应急采购', '流程']);
  });

  it('joins adjacent single characters into words of two, after single-character stop words are dropped', () => {
    // 年|假 with no platform word for it: joined. 干 stands alone between stop words: dropped.
    const plain = new SegmenterService({ ok: true, segmenter: { name: 'split', cut: (t) => [...t] } });
    expect(plain.keywordTerms('休假')).toEqual(['休假']);
    // 我 and 了 are stop words of one character: 干 is left alone and dropped, never joined across them.
    expect(plain.keywordTerms('我干了活')).toEqual([]);
    // Three side by side: two overlapping words of two.
    expect(plain.keywordTerms('培训费')).toEqual(['培训', '训费']);
  });

  it('never yields a sliding fragment of three characters', () => {
    for (const q of ['我在集团干了12年了，一年有几天年假？', '出差住宿费超预算怎么办', '涉密人员脱密期是多久']) {
      const terms = jieba.keywordTerms(q);
      const fragments = keywordTerms(q).filter((t) => [...t].length === 3 && !terms.includes(t));
      for (const fragment of fragments) expect(terms).not.toContain(fragment);
      expect(terms.some((t) => ['我在集', '在集团', '集团干'].includes(t))).toBe(false);
    }
  });

  it('folds fullwidth letters and digits before it cuts (NFKC)', () => {
    expect(jieba.keywordTerms('ＡＢＣ１２３型号')).toEqual(['型号', 'ABC123']);
  });
});

describe('SegmenterService — everything else is cut as the knowledge adapters cut it today', () => {
  // The cases the adapters pin on `keywordTerms`, with no Han run in them.
  const cases = [
    'What is the X-200 pump? v1.2, a/b; #tag (part 7731)',
    'pump PUMP Pump',
    Array.from({ length: 40 }, (_, i) => `w${i}`).join(' '),
    'コーヒー代',
    '휴가는',
    'コーヒー 휴가는 v1.2',
    '?! …',
  ];
  it('answers exactly what keywordTerms answers for English, codes, figures, kana and Hangul', () => {
    for (const q of cases) {
      expect(jieba.keywordTerms(q), q).toEqual(keywordTerms(q));
      expect(windows.keywordTerms(q), q).toEqual(keywordTerms(q));
    }
  });

  it('keeps a run holding kana whole for the sliding windows, its Han characters included', () => {
    expect(jieba.keywordTerms('休暇の申請')).toEqual(keywordTerms('休暇の申請'));
  });

  it('cuts a Thai run with Intl.Segmenter', () => {
    const terms = jieba.keywordTerms('ลาพักร้อนกี่วัน');
    expect(terms.length).toBeGreaterThan(1);
    expect(terms.join('')).toBe('ลาพักร้อนกี่วัน');
  });
});

describe('SegmenterService — supplied entries over the platform defaults', () => {
  it('keeps a supplied word whole and drops a supplied stop word', () => {
    const entries: SegmenterEntry[] = [
      { term: '明规条款', kind: 'word' },
      { term: '集团', kind: 'stop_word' },
    ];
    // 集团 dropped, 明规条款 whole, 怎么 a stop word, 查 alone.
    expect(jieba.keywordTerms('集团明规条款怎么查', { entries })).toEqual(['明规条款']);
    expect(jieba.keywordTerms('集团明规条款怎么查')).not.toContain('明规条款');
  });

  it('withdraws a platform stop word or word with a disabled entry', () => {
    expect(jieba.keywordTerms('是否报销')).toEqual(['报销']);
    expect(jieba.keywordTerms('是否报销', { entries: [{ term: '是否', kind: 'stop_word', enabled: false }] })).toEqual(['是否', '报销']);
    expect(jieba.keywordTerms('年假', { entries: [{ term: '年假', kind: 'word', enabled: false }] })).toEqual(['年假']);
  });

  it('lets a later entry for the same term win, and ignores an entry for another purpose', () => {
    const entries: SegmenterEntry[] = [
      { term: '报销', kind: 'stop_word' },
      { term: '报销', kind: 'word' },
      { term: '流程', kind: 'stop_word', purpose: 'record_search' },
      { term: '审批', kind: 'stop_word', purpose: 'both' },
    ];
    expect(jieba.keywordTerms('报销审批流程', { entries })).toEqual(['报销', '流程']);
  });

  it('keeps a supplied word whole when the dictionary segmenter failed to load', () => {
    const entries: SegmenterEntry[] = [{ term: '明规条款', kind: 'word' }];
    expect(windows.status()).toEqual({
      engine: 'sliding_window', fallbackReason: 'load_failed', error: 'Cannot find native binding', purposes: ['knowledge'],
    });
    const terms = windows.keywordTerms('明规条款怎么查', { entries });
    expect(terms[0]).toBe('明规条款');
    // Without the entry the windows cut it, as today.
    expect(windows.keywordTerms('明规条款')).toEqual(keywordTerms('明规条款'));
  });

  it('answers exactly the sliding windows on the fallback when no layered word is in the question', () => {
    for (const q of ['出差住宿标准', 'X-200型号的保修期', '第〢〣号']) expect(windows.keywordTerms(q), q).toEqual(keywordTerms(q));
  });
});

describe('SegmenterService — purpose', () => {
  it('defaults to knowledge and refuses record_search with NOT_IMPLEMENTED', () => {
    expect(jieba.keywordTerms('年假', { purpose: 'knowledge' })).toEqual(jieba.keywordTerms('年假'));
    let thrown: unknown;
    try {
      jieba.keywordTerms('年假', { purpose: 'record_search' });
    } catch (e) {
      thrown = e;
    }
    expect(thrown).toMatchObject({ code: 'NOT_IMPLEMENTED', status: 501 });
  });
});

describe('isNotInstalled', () => {
  it('tells the package missing apart from the package failing to load', () => {
    const missing = Object.assign(new Error("Cannot find package '@node-rs/jieba' imported from /x.js"), { code: 'ERR_MODULE_NOT_FOUND' });
    const nested = Object.assign(new Error("Cannot find module '@node-rs/jieba-linux-x64-gnu'"), { code: 'MODULE_NOT_FOUND' });
    expect(isNotInstalled(missing)).toBe(true);
    expect(isNotInstalled(Object.assign(new Error("Cannot find module '@node-rs/jieba'"), { code: 'MODULE_NOT_FOUND' }))).toBe(true);
    expect(isNotInstalled(nested)).toBe(false);
    expect(isNotInstalled(new Error('Cannot find native binding'))).toBe(false);
  });
});
