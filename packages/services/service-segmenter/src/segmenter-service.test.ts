// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

// The segmenter's rule, case by case: dictionary words for a Han run, the
// sliding windows of `@objectstack/core` for everything else, the layered
// words, the fallback and the refused purpose.

import { describe, expect, it } from 'vitest';
import { keywordTerms } from '@objectstack/core';
import type { SegmenterEntry } from '@objectstack/spec/contracts';
import { SegmenterService, createSegmenterService, keyOf } from './segmenter-service.js';
import { PLATFORM_WORDS } from './platform-words.js';
import { isNotInstalled, jiebaLoader, type SegmenterLoad } from './jieba-loader.js';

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
    // Of the windows' three-character pieces, only those that are dictionary words come back.
    const shared = (q: string): string[] => {
      const pieces = keywordTerms(q).filter((t) => [...t].length === 3);
      expect(pieces.length, q).toBeGreaterThan(2);
      return jieba.keywordTerms(q).filter((t) => pieces.includes(t));
    };
    expect(shared('我在集团干了12年了，一年有几天年假？')).toEqual([]);
    expect(shared('涉密人员脱密期是多久')).toEqual(['脱密期']);
    expect(shared('出差住宿费超预算怎么办')).toEqual(['住宿费', '超预算']);
  });

  it('drops a stop word only as a whole word, never out of a word that holds it', () => {
    // 年假 is a platform word, but jieba weighs it: 去年 | 假期 is the likelier cut.
    expect(jieba.keywordTerms('去年假期多少天')).toEqual(['去年', '假期']);
    // The stop word 还是 sits across 归还 | 是否; it removes neither.
    expect(jieba.keywordTerms('设备归还是否需要审批')).toEqual(['设备', '归还', '审批']);
    // The stop word 所以 sits across 场所 | 以外.
    expect(jieba.keywordTerms('办公场所以外')).toEqual(['办公', '场所', '以外']);
  });

  it('folds fullwidth letters and digits before it cuts (NFKC), and a folded separator still separates', () => {
    expect(jieba.keywordTerms('ＡＢＣ１２３型号')).toEqual(['型号', 'ABC123']);
    // … is a separator; NFKC folds it to ..., which is not. It still splits the two terms.
    expect(jieba.keywordTerms('pump…valve')).toEqual(['pump', 'valve']);
    expect(jieba.keywordTerms('pump…valve')).toEqual(keywordTerms('pump…valve'));
  });
});

describe('SegmenterService — one jieba per process', () => {
  it('shares one segmenter among every service and every loader call', async () => {
    const [a, b] = await Promise.all([createSegmenterService(), createSegmenterService()]);
    const segmenterOf = (s: SegmenterService): unknown => (s as unknown as { segmenter: unknown }).segmenter;
    expect(segmenterOf(a)).toBeDefined();
    expect(segmenterOf(a)).toBe(segmenterOf(b));
    expect(segmenterOf(a)).toBe(segmenterOf(jieba));
    expect(await jiebaLoader()()).toBe(await jiebaLoader('cut')());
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

  it('withdraws a platform stop word, or an earlier entry, with a disabled entry', () => {
    expect(jieba.keywordTerms('是否报销')).toEqual(['报销']);
    expect(jieba.keywordTerms('是否报销', { entries: [{ term: '是否', kind: 'stop_word', enabled: false }] })).toEqual(['是否', '报销']);
    const word: SegmenterEntry = { term: '明规条款', kind: 'word' };
    expect(jieba.keywordTerms('明规条款', { entries: [word] })).toEqual(['明规条款']);
    expect(jieba.keywordTerms('明规条款', { entries: [word, { ...word, enabled: false }] })).not.toContain('明规条款');
    // A platform word lives in jieba's dictionary, which an entry does not reach (the contract says so).
    expect(jieba.keywordTerms('年假', { entries: [{ term: '年假', kind: 'word', enabled: false }] })).toEqual(['年假']);
  });

  it('keeps a supplied word whole in any script, wherever the question spells it', () => {
    const entries: SegmenterEntry[] = [
      { term: 'OA审批', kind: 'word' },
      { term: '5g套餐', kind: 'word' },
      { term: 'コーヒー代', kind: 'word' },
      { term: 'sick leave', kind: 'word' },
    ];
    expect(jieba.keywordTerms('OA审批流程怎么走', { entries })).toEqual(['OA审批', '流程']);
    // Matched after NFKC and case-insensitively: the fullwidth 5Ｇ folds, the case differs.
    expect(jieba.keywordTerms('５Ｇ套餐多少钱', { entries })).toEqual(['5G套餐']);
    expect(jieba.keywordTerms('コーヒー代は経費ですか', { entries })[0]).toBe('コーヒー代');
    expect(jieba.keywordTerms('how many days of sick  leave', { entries })).toEqual(['sick leave', 'how', 'many', 'days', 'of']);
    // A spaced-script edge touching another letter is not a match: OA is not found in OAuth.
    expect(jieba.keywordTerms('OAuth登录', { entries: [{ term: 'OA', kind: 'word' }] })).toEqual(['登录', 'OAuth']);
  });

  it('does not find a supplied word that holds a separator other than a single space', () => {
    // The question is split at the keyword separators before the words are matched, so a word holding
    // one never matches whole (the contract says so); the pieces around the separator are cut as usual.
    const entries: SegmenterEntry[] = [
      { term: 'R&D', kind: 'word' },
      { term: '《员工手册》', kind: 'word' },
    ];
    const rd = jieba.keywordTerms('R&D预算怎么申请', { entries });
    expect(rd).not.toContain('R&D');
    expect(rd).toEqual(jieba.keywordTerms('R&D预算怎么申请'));
    const handbook = jieba.keywordTerms('《员工手册》在哪里看', { entries });
    expect(handbook).not.toContain('《员工手册》');
    expect(handbook).toEqual(jieba.keywordTerms('《员工手册》在哪里看'));
    // Control: the same title without its marks is found whole.
    expect(jieba.keywordTerms('员工手册在哪里看', { entries: [{ term: '员工手册', kind: 'word' }] })).toContain('员工手册');
  });

  it('reads the entries afresh on every call, an array changed in place included; empty is the same as absent', () => {
    const entries: SegmenterEntry[] = [];
    expect(jieba.keywordTerms('明规条款怎么查', { entries })).toEqual(jieba.keywordTerms('明规条款怎么查'));
    entries.push({ term: '明规条款', kind: 'word' });
    expect(jieba.keywordTerms('明规条款怎么查', { entries })).toEqual(['明规条款']);
    entries[0] = { term: '明规条款', kind: 'stop_word' };
    expect(jieba.keywordTerms('明规条款怎么查', { entries })).not.toContain('明规条款');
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

describe('SegmenterService — cut: the terms and the stop words dropped, one cut with keywordTerms', () => {
  const QUESTIONS = ['出差住宿费2000元以下需要审批吗', '涉密人员脱密期是多久', '我在集团干了12年了，一年有几天年假？', 'X-200 leave policy'];
  const ENTRIES: SegmenterEntry[] = [{ term: '审批', kind: 'stop_word' }, { term: '明规条款', kind: 'word' }];

  it('answers as terms exactly what keywordTerms answers, on the dictionary and the fallback, with entries or none', () => {
    for (const service of [jieba, windows]) {
      for (const q of QUESTIONS) {
        expect(service.cut(q).terms, q).toEqual(service.keywordTerms(q));
        expect(service.cut(q, { entries: ENTRIES }).terms, q).toEqual(service.keywordTerms(q, { entries: ENTRIES }));
      }
    }
  });

  it('reports the platform and the supplied stop words it dropped, once each, in question order', () => {
    expect(jieba.cut('出差住宿费2000元以下需要审批吗').stopWords).toEqual(['需要', '吗']);
    expect(jieba.cut('出差住宿费2000元以下需要审批吗', { entries: ENTRIES }).stopWords).toEqual(['需要', '审批', '吗']);
    expect(jieba.cut('需要什么？需要多久？').stopWords).toEqual(['需要', '什么', '多久']);
    // The fallback takes a stop word of two characters out of the run before it windows it.
    expect(windows.cut('涉密人员脱密期是多久').stopWords).toEqual(['多久']);
    // A question with no stop word reports none.
    expect(jieba.cut('X-200 leave policy').stopWords).toEqual([]);
  });

  it('does not report a platform stop word a disabled entry withdraws: it is a term again', () => {
    const withdrawn = jieba.cut('需要审批吗', { entries: [{ term: '需要', kind: 'stop_word', enabled: false }] });
    expect(withdrawn.stopWords).toEqual(['吗']);
    expect(withdrawn.terms).toContain('需要');
  });

  it('refuses record_search as keywordTerms does', () => {
    let thrown: unknown;
    try {
      jieba.cut('年假', { purpose: 'record_search' });
    } catch (e) {
      thrown = e;
    }
    expect(thrown).toMatchObject({ code: 'NOT_IMPLEMENTED', status: 501 });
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
    // Hand-built errors, spelled as Node spells them (measured: an ESM import and a require of a missing package).
    const missing = Object.assign(new Error("Cannot find package '@node-rs/jieba' imported from /x.js"), { code: 'ERR_MODULE_NOT_FOUND' });
    const nested = Object.assign(new Error("Cannot find module '@node-rs/jieba-linux-x64-gnu'"), { code: 'MODULE_NOT_FOUND' });
    expect(isNotInstalled(missing)).toBe(true);
    expect(isNotInstalled(Object.assign(new Error("Cannot find module '@node-rs/jieba'"), { code: 'MODULE_NOT_FOUND' }))).toBe(true);
    expect(isNotInstalled(nested)).toBe(false);
    expect(isNotInstalled(new Error('Cannot find native binding'))).toBe(false);
  });
});

describe('keyOf — the one comparison key', () => {
  it('is NFKC, trimmed, lower case', () => {
    expect(keyOf(' ＯＡ审批 ')).toBe('oa审批');
  });

  it("spells every platform word as its own key, so sys_search_term's raw-text platform-word rule is the service's compare", () => {
    // The object's rule compares the stored term as written; a future word in
    // upper case or full-width form would let its other spelling be disabled
    // past the rule. Read against the exported key itself, so it cannot drift.
    for (const term of PLATFORM_WORDS) expect(keyOf(term), term).toBe(term);
  });
});
