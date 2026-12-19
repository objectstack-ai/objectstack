// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The benchmark's scorer: hit@3 over RECORDED hits.
 *
 * Pure and offline: it reads a corpus and, per retrieval mode, the ranked
 * article ids each question's search answered, and touches nothing else. A
 * run records its hits first and scores them through this module, so a
 * recorded reading can be scored again later, and CI tests the scorer without
 * an embedder.
 *
 * ## hit@3
 *
 * A question scores a hit in a mode when any article it expects is among the
 * first {@link HIT_AT} DISTINCT article ids its search answered, in answer
 * order. A search that answered nothing is a miss. A question the recording
 * does not carry at all is refused: an unmeasured question is never scored as
 * a miss, and a mode the run did not measure is never a 0.
 */

import type { BenchCorpus, CorpusLanguage, QuestionKind } from './corpus.js';

/** The rank cut-off: hit@3. */
export const HIT_AT = 3;

/** The retrieval modes the benchmark reads, in report order. */
export const BENCH_MODES = ['vector', 'keyword', 'hybrid'] as const;
export type BenchMode = (typeof BENCH_MODES)[number];

/** Per mode, per question id: the article ids its search answered, best first. */
export type RecordedHits = Partial<Record<BenchMode, Record<string, string[]>>>;

export interface Tally {
  total: number;
  hits: number;
  /** `hits / total`, rounded to four places. */
  hitAt3: number;
}

export interface ModeScore extends Tally {
  mode: BenchMode;
  byLang: Partial<Record<CorpusLanguage, Tally>>;
  byKind: Partial<Record<QuestionKind, Tally>>;
  /** Question ids that missed, in corpus order. */
  misses: string[];
}

/** The first `n` distinct ids of `ranked`, in order. */
export function topDistinct(ranked: readonly string[], n: number = HIT_AT): string[] {
  const out: string[] = [];
  for (const id of ranked) {
    if (out.length >= n) break;
    if (!out.includes(id)) out.push(id);
  }
  return out;
}

/** Whether a question's ranked answer is a hit@3 for its expected articles. */
export function isHitAt3(ranked: readonly string[], expected: readonly string[]): boolean {
  return topDistinct(ranked).some((id) => expected.includes(id));
}

function tally(total: number, hits: number): Tally {
  return { total, hits, hitAt3: total === 0 ? 0 : Math.round((hits / total) * 10_000) / 10_000 };
}

/**
 * Score one mode's recording. Throws when the recording lacks a question of
 * the corpus or names one the corpus does not hold.
 */
export function scoreMode(corpus: BenchCorpus, mode: BenchMode, recorded: Record<string, string[]>): ModeScore {
  const known = new Set(corpus.questions.map((q) => q.id));
  const unknown = Object.keys(recorded).filter((id) => !known.has(id));
  if (unknown.length > 0) {
    throw new Error(`knowledge-bench: the '${mode}' recording names questions not in the corpus: ${unknown.join(', ')}`);
  }
  const missing = corpus.questions.filter((q) => !Array.isArray(recorded[q.id])).map((q) => q.id);
  if (missing.length > 0) {
    throw new Error(
      `knowledge-bench: the '${mode}' recording has no answer for ${missing.join(', ')} — ` +
        'an unmeasured question is never scored as a miss',
    );
  }
  const counts = { all: [0, 0], lang: new Map<CorpusLanguage, [number, number]>(), kind: new Map<QuestionKind, [number, number]>() };
  const misses: string[] = [];
  const bump = <K>(m: Map<K, [number, number]>, k: K, hit: boolean) => {
    const c = m.get(k) ?? [0, 0];
    c[0] += 1;
    if (hit) c[1] += 1;
    m.set(k, c);
  };
  for (const q of corpus.questions) {
    const hit = isHitAt3(recorded[q.id], q.expected);
    counts.all[0] += 1;
    if (hit) counts.all[1] += 1;
    else misses.push(q.id);
    bump(counts.lang, q.lang, hit);
    bump(counts.kind, q.kind, hit);
  }
  return {
    mode,
    ...tally(counts.all[0], counts.all[1]),
    byLang: Object.fromEntries([...counts.lang].map(([k, [t, h]]) => [k, tally(t, h)])),
    byKind: Object.fromEntries([...counts.kind].map(([k, [t, h]]) => [k, tally(t, h)])),
    misses,
  };
}

/** Score every mode the recording carries, in {@link BENCH_MODES} order; a mode it does not carry is left out, never 0. */
export function scoreRecording(corpus: BenchCorpus, recorded: RecordedHits): ModeScore[] {
  return BENCH_MODES.filter((m) => recorded[m] !== undefined).map((m) => scoreMode(corpus, m, recorded[m]!));
}
