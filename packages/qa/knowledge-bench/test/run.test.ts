// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The run's plumbing, offline: the fixed corpus through the knowledge service
 * and the libSQL store on `:memory:`, with a fixed bag-of-words embedder in
 * place of the operator's. What it proves is that every mode indexes the
 * whole corpus and records an answer for every question, and that every way
 * a run can fail writes "not measured", never a score. ⛔ The numbers it gets
 * are about the fake embedder, not retrieval quality: no score is pinned here
 * and none is ever published from it.
 */

import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type { IEmbedder, ISegmenterService } from '@objectstack/spec/contracts';
import { createSegmenterService } from '@objectstack/service-segmenter';
import { runBench } from '../src/bench.js';
import { loadCorpus } from '../src/corpus.js';
import { recordHits } from '../src/run.js';
import { BENCH_MODES } from '../src/score.js';

/** Each lower-cased Latin word, and each CJK character, hashed into a slot and counted; unit length. */
class BagOfWordsEmbedder implements IEmbedder {
  readonly id = 'bag-of-words';
  readonly model = 'bag-of-words';
  readonly dimensions = 64;
  texts: string[] = [];
  async embed(texts: string[]): Promise<number[][]> {
    this.texts.push(...texts);
    return texts.map((t) => {
      const v = new Array<number>(this.dimensions).fill(0);
      for (const token of t.toLowerCase().match(/[a-z0-9]+|[\u4e00-\u9fff]/g) ?? []) {
        v[createHash('sha256').update(token).digest().readUInt32BE(0) % this.dimensions] += 1;
      }
      const norm = Math.hypot(...v);
      return norm === 0 ? v : v.map((x) => x / norm);
    });
  }
}

/** The kernel's segmenter on its sliding-window fallback: no native dictionary in the test process. */
const slidingSegmenter = (): Promise<ISegmenterService> =>
  createSegmenterService({ loader: async () => ({ ok: false, reason: 'not_installed', error: 'not loaded in tests' }) });

const corpus = loadCorpus();
const articleIds = new Set(corpus.articles.map((a) => a.id));

describe('recording hits through the knowledge service and the libSQL store', () => {
  it('records, in every mode, an answer of at most three corpus articles for every question', async () => {
    const embedder = new BagOfWordsEmbedder();
    const run = await recordHits({ corpus, embedder, segmenter: await slidingSegmenter() });
    expect(Object.keys(run.hits)).toEqual([...BENCH_MODES]);
    for (const mode of BENCH_MODES) {
      const answers = run.hits[mode]!;
      expect(Object.keys(answers).sort()).toEqual(corpus.questions.map((q) => q.id).sort());
      for (const ids of Object.values(answers)) {
        expect(ids.length).toBeLessThanOrEqual(3);
        for (const id of ids) expect(articleIds.has(id)).toBe(true);
      }
    }
    // Each distinct text is embedded once, whatever the number of modes.
    expect(new Set(embedder.texts).size).toBe(embedder.texts.length);
    expect(run.embedded).toBe(embedder.texts.length);
    // A question that is an article's own text finds that article first, in each mode.
    const text = corpus.articles.find((a) => a.id === 'en-04')!.body;
    const probe = await recordHits({
      corpus: { ...corpus, questions: [{ id: 'probe', lang: 'en', kind: 'lexical', question: text, expected: ['en-04'] }] },
      embedder,
    });
    expect(BENCH_MODES.map((mode) => [mode, probe.hits[mode]!.probe[0]])).toEqual(BENCH_MODES.map((mode) => [mode, 'en-04']));
    expect(run.embedding).toEqual({ model: 'bag-of-words', dimensions: 64 });
  }, 60_000);

  it('a run whose embedder fails records nothing', async () => {
    const failing: IEmbedder = { id: 'down', dimensions: 8, embed: async () => Promise.reject(new Error('upstream 503')) };
    await expect(recordHits({ corpus, embedder: failing })).rejects.toThrow();
  });
});

describe('a run, from the environment to a reading', () => {
  it('with no embedder configured: "not measured", exit 0, and no score', async () => {
    const { record, exit } = await runBench({ env: {}, corpus });
    expect(exit).toBe(0);
    expect(record).toMatchObject({ status: 'not_measured', reason: expect.stringMatching(/no embedder is configured/) });
    expect(record).not.toHaveProperty('scores');
  });

  it('with an embedder setting that does not hold: "not measured", exit 2', async () => {
    const { record, exit } = await runBench({ env: { OS_AI_EMBEDDER_PROVIDER: 'openai' }, corpus });
    expect(exit).toBe(2);
    expect(record.status).toBe('not_measured');
  });

  it('with an embedder that fails: "not measured", exit 1, the key cut out of the reason', async () => {
    const key = 'sk-bench-test-key';
    const { record, exit } = await runBench({
      env: { OS_AI_EMBEDDER_PROVIDER: 'openai', OS_AI_EMBEDDER_API_KEY: key },
      corpus,
      makeEmbedder: () => ({ id: 'x', dimensions: 8, embed: async () => Promise.reject(new Error(`refused for ${key}`)) }),
      makeSegmenter: slidingSegmenter,
    });
    expect(exit).toBe(1);
    expect(record).toMatchObject({ status: 'not_measured', reason: expect.stringMatching(/^the run failed: /) });
    expect(record).not.toHaveProperty('scores');
    expect(JSON.stringify(record)).not.toContain(key);
  });

  it('with an embedder: a measured reading scoring every mode, naming the segmenter and no key', async () => {
    const key = 'sk-bench-test-key';
    const { record, exit } = await runBench({
      env: { OS_AI_EMBEDDER_PROVIDER: 'openai', OS_AI_EMBEDDER_API_KEY: key },
      corpus,
      makeEmbedder: () => new BagOfWordsEmbedder(),
      makeSegmenter: slidingSegmenter,
    });
    expect(exit).toBe(0);
    if (record.status !== 'measured') throw new Error(`expected a measured reading, got: ${record.reason}`);
    expect(record.scores.map((s) => [s.mode, s.total])).toEqual(BENCH_MODES.map((m) => [m, corpus.questions.length]));
    expect(record.segmenter).toBe('sliding_window:not_installed');
    expect(record.embedder).toEqual({ provider: 'openai', model: 'bag-of-words', dimensions: 64 });
    expect(JSON.stringify(record)).not.toContain(key);
  }, 60_000);
});
