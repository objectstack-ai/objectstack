// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

// The fixture the card's acceptance names: colloquial Chinese questions over
// policy clauses, ranked by the keyword leg alone. It measures the sliding
// windows the knowledge adapters cut today against jieba's two cuts, pins that
// the segmenter's hit@3 rises over the windows, and pins which jieba cut the
// service runs (`JIEBA_CUT_MODE`) as the one this measurement picked.
//
// The ranker stands in for a store's keyword leg without a database: a clause
// scores one point for each distinct term it holds as a substring (what
// `content LIKE` matches), ties broken by corpus order. Deterministic: no
// vectors, no clock, no randomness.

import { describe, expect, it } from 'vitest';
import { keywordTerms } from '@objectstack/core';
import { JIEBA_CUT_MODE, jiebaLoader } from './jieba-loader.js';
import { createSegmenterService } from './segmenter-service.js';
import { PLATFORM_WORDS } from './platform-words.js';
import { CLAUSES, QUESTIONS } from './__fixtures__/policy-clauses.js';

function rank(terms: readonly string[]): string[] {
  return CLAUSES.map((clause, order) => ({
    id: clause.id,
    order,
    score: terms.filter((t) => clause.text.toLowerCase().includes(t.toLowerCase())).length,
  }))
    .filter((c) => c.score > 0)
    .sort((a, b) => b.score - a.score || a.order - b.order)
    .map((c) => c.id);
}

function hitAt(k: number, cut: (q: string) => string[]): number {
  return QUESTIONS.filter(({ q, expect }) => rank(cut(q)).slice(0, k).includes(expect)).length;
}

const cut = await createSegmenterService({ loader: jiebaLoader('cut') });
const cutForSearch = await createSegmenterService({ loader: jiebaLoader('cutForSearch') });
const service = await createSegmenterService();

describe('segmenter fixture — keyword-only retrieval over policy clauses', () => {
  const measured = {
    windows: hitAt(3, keywordTerms),
    cut: hitAt(3, (q) => cut.keywordTerms(q)),
    cutForSearch: hitAt(3, (q) => cutForSearch.keywordTerms(q)),
  };
  const termsPerQuestion = (f: (q: string) => string[]): number =>
    Math.round((QUESTIONS.reduce((n, { q }) => n + f(q).length, 0) / QUESTIONS.length) * 10) / 10;
  const detail = {
    hitAt1: { windows: hitAt(1, keywordTerms), cut: hitAt(1, (q) => cut.keywordTerms(q)), cutForSearch: hitAt(1, (q) => cutForSearch.keywordTerms(q)) },
    termsPerQuestion: {
      windows: termsPerQuestion(keywordTerms),
      cut: termsPerQuestion((q) => cut.keywordTerms(q)),
      cutForSearch: termsPerQuestion((q) => cutForSearch.keywordTerms(q)),
    },
  };

  it('records the measurement', () => {
    // Printed so a run of this file reads the three numbers off its output.
    console.info(`segmenter fixture, ${QUESTIONS.length} questions: hit@3 ${JSON.stringify(measured)} · ${JSON.stringify(detail)}`);
    expect(cut.status().engine).toBe('dictionary');
  });

  it('raises keyword-only hit@3 over the sliding windows', () => {
    expect(measured.cut).toBeGreaterThan(measured.windows);
    expect(hitAt(3, (q) => service.keywordTerms(q))).toBeGreaterThan(measured.windows);
  });

  it('runs the jieba cut this measurement picked', () => {
    // The cut with the higher hit@3 wins; on a tie the plain cut, which sends fewer terms.
    const picked = measured.cutForSearch > measured.cut ? 'cutForSearch' : 'cut';
    expect(JIEBA_CUT_MODE).toBe(picked);
  });

  it('keeps 年假, 脱密, 应急采购 and 超预算 whole', () => {
    expect(service.keywordTerms('我在集团干了12年了，一年有几天年假？')).toContain('年假');
    expect(service.keywordTerms('同事辞职了，脱密怎么算')).toContain('脱密');
    expect(service.keywordTerms('设备坏了，应急采购怎么弄')).toContain('应急采购');
    expect(service.keywordTerms('这次出差的费用超预算了怎么办')).toContain('超预算');
  });

  it('yields no three-character sliding fragment for any question', async () => {
    const raw = await jiebaLoader('cut')();
    if (!raw.ok) throw new Error(raw.error);
    for (const { q } of QUESTIONS) {
      // A term of three characters or more is a dictionary word, the segmenter's own or a platform word, never a window.
      const words = new Set([...raw.segmenter.cut(q.normalize('NFKC')), ...PLATFORM_WORDS]);
      for (const term of service.keywordTerms(q).filter((t) => /^\p{Script=Han}{3,}$/u.test(t))) expect(words, `${q} → ${term}`).toContain(term);
    }
    expect(service.keywordTerms('我在集团干了12年了，一年有几天年假？')).not.toEqual(expect.arrayContaining(['我在集']));
    for (const window of ['我在集', '在集团', '集团干', '团干了']) expect(keywordTerms('我在集团干了12年了，一年有几天年假？')).toContain(window);
  });
});
