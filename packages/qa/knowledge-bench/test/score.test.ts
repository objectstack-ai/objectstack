// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The scorer over RECORDED hits, offline: no service, no store, no embedder.
 * The discrimination cases are the point — a wrong ranking must fail hit@3, so
 * a scorer that answers "hit" for everything cannot pass this file.
 */

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { corpusHash, loadCorpus, parseCorpus, type BenchCorpus } from '../src/corpus.js';
import { notMeasuredRecord, rescore, summarize, type MeasuredRecord } from '../src/record.js';
import { isHitAt3, scoreMode, scoreRecording, topDistinct } from '../src/score.js';

const mini = parseCorpus(JSON.parse(readFileSync(new URL('./fixtures/mini-corpus.json', import.meta.url), 'utf8')));
const reading = (): MeasuredRecord =>
  JSON.parse(readFileSync(new URL('./fixtures/mini-reading.json', import.meta.url), 'utf8')) as MeasuredRecord;

describe('hit@3', () => {
  it('counts the expected article at rank 1, 2 or 3 as a hit', () => {
    expect(isHitAt3(['x', 'y', 'a'], ['a'])).toBe(true);
    expect(isHitAt3(['a'], ['a'])).toBe(true);
    expect(isHitAt3(['x', 'a'], ['b', 'a'])).toBe(true);
  });

  it('a wrong ranking fails: the expected article at rank 4, or not answered, is a miss', () => {
    expect(isHitAt3(['x', 'y', 'z', 'a'], ['a'])).toBe(false);
    expect(isHitAt3(['x', 'y', 'z'], ['a'])).toBe(false);
    expect(isHitAt3([], ['a'])).toBe(false);
  });

  it('ranks distinct articles: a repeated article does not push another out of the top 3, nor pull one in', () => {
    expect(topDistinct(['x', 'x', 'y', 'a'])).toEqual(['x', 'y', 'a']);
    expect(isHitAt3(['x', 'x', 'y', 'a'], ['a'])).toBe(true);
    expect(isHitAt3(['x', 'x', 'y', 'z', 'a'], ['a'])).toBe(false);
  });
});

describe('scoring a recorded reading', () => {
  it('scores each mode of the fixture reading, by language and by kind, naming the misses', () => {
    const scores = scoreRecording(mini, reading().hits);
    expect(scores.map((s) => [s.mode, s.hits, s.total, s.hitAt3])).toEqual([
      ['vector', 6, 6, 1],
      ['keyword', 3, 6, 0.5],
      ['hybrid', 5, 6, 0.8333],
    ]);
    const keyword = scores[1];
    expect(keyword.misses).toEqual(['q2', 'q3', 'q6']);
    expect(keyword.byLang).toEqual({ en: { total: 4, hits: 2, hitAt3: 0.5 }, zh: { total: 2, hits: 1, hitAt3: 0.5 } });
    expect(keyword.byKind).toEqual({ lexical: { total: 3, hits: 3, hitAt3: 1 }, paraphrase: { total: 3, hits: 0, hitAt3: 0 } });
    // The hybrid miss is the de-duplication case: a2 is the 5th answer and the 4th distinct article.
    expect(scores[2].misses).toEqual(['q2']);
  });

  it('a perfect ranking scores 1 and the same hits shifted one rank past the cut score 0', () => {
    const perfect = Object.fromEntries(mini.questions.map((q) => [q.id, [q.expected[0], 'pad1', 'pad2']]));
    const shifted = Object.fromEntries(mini.questions.map((q) => [q.id, ['pad1', 'pad2', 'pad3', ...q.expected]]));
    expect(scoreMode(mini, 'vector', perfect).hitAt3).toBe(1);
    const wrong = scoreMode(mini, 'vector', shifted);
    expect(wrong.hits).toBe(0);
    expect(wrong.misses).toEqual(mini.questions.map((q) => q.id));
  });

  it('refuses a recording that lacks a question: an unmeasured question is never scored as a miss', () => {
    const { q6: _dropped, ...partial } = reading().hits.vector!;
    expect(() => scoreMode(mini, 'vector', partial)).toThrow(/no answer for q6/);
  });

  it('refuses a recording that names a question the corpus does not hold', () => {
    expect(() => scoreMode(mini, 'vector', { ...reading().hits.vector!, q99: ['a1'] })).toThrow(/not in the corpus: q99/);
  });

  it('leaves out a mode the recording does not carry, never scoring it 0', () => {
    const { vector } = reading().hits;
    expect(scoreRecording(mini, { vector }).map((s) => s.mode)).toEqual(['vector']);
  });

  it('scores a reading again from its hits, and refuses one taken on another corpus', () => {
    const recorded = { ...reading(), corpus: { ...reading().corpus, hash: corpusHash(mini) } };
    expect(rescore(mini, recorded)?.map((s) => s.hits)).toEqual([6, 3, 5]);
    expect(() => rescore(mini, reading())).toThrow(/readings of two corpora are not compared/);
  });
});

describe('a reading that was not measured', () => {
  it('carries the reason and no score at all', () => {
    const record = notMeasuredRecord({ corpus: mini, reason: 'no embedder is configured', at: new Date(0) });
    expect(record).toMatchObject({ status: 'not_measured', reason: 'no embedder is configured' });
    expect(record).not.toHaveProperty('scores');
    expect(record).not.toHaveProperty('hits');
    expect(rescore(mini, record)).toBeUndefined();
    expect(summarize(record)).toBe('knowledge-bench: NOT MEASURED — no embedder is configured');
  });
});

describe('the fixed corpus', () => {
  const corpus: BenchCorpus = loadCorpus();

  it('holds Chinese and English articles and questions, each question naming articles that exist', () => {
    const ids = new Set(corpus.articles.map((a) => a.id));
    for (const lang of ['en', 'zh'] as const) {
      expect(corpus.articles.some((a) => a.lang === lang)).toBe(true);
      expect(corpus.questions.some((q) => q.lang === lang)).toBe(true);
    }
    for (const q of corpus.questions) for (const e of q.expected) expect(ids.has(e)).toBe(true);
  });

  it('refuses a corpus that does not hold together, naming each problem', () => {
    const broken = {
      ...corpus,
      articles: [...corpus.articles, corpus.articles[0]],
      questions: [{ ...corpus.questions[0], expected: ['nope'] }],
    };
    expect(() => parseCorpus(broken)).toThrow(/appears twice.*expects article 'nope'.*no question is in 'zh'/);
  });
});
