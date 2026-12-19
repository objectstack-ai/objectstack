// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The reading a run writes: either `measured`, with the recorded hits and the
 * scores computed from them, or `not_measured`, with the reason and NO score.
 * A run that has no embedder, or whose embedder or store failed, is never
 * written as a 0.
 *
 * Pure: building a record and scoring a recorded one again read nothing but
 * their arguments.
 */

import { corpusHash, type BenchCorpus } from './corpus.js';
import type { EmbedderDescriptor } from './embedder-config.js';
import { HIT_AT, scoreRecording, type ModeScore, type RecordedHits } from './score.js';

export const RECORD_KIND = 'knowledge-retrieval-bench';
export const RECORD_VERSION = 1;

interface RecordBase {
  kind: typeof RECORD_KIND;
  recordVersion: typeof RECORD_VERSION;
  /** When the run ended (ISO 8601). */
  at: string;
  /** The commit the run measured, when the runner could read it. */
  commit?: string;
  corpus: { id: string; version: number; hash: string; articles: number; questions: number };
  hitAt: typeof HIT_AT;
}

export interface MeasuredRecord extends RecordBase {
  status: 'measured';
  embedder: EmbedderDescriptor;
  /** The store the hits came from. */
  store: 'knowledge-turso';
  /** How the knowledge service cut keyword terms: jieba's dictionary, or the sliding-window fallback. */
  segmenter: string;
  durationMs: number;
  scores: ModeScore[];
  hits: RecordedHits;
}

export interface NotMeasuredRecord extends RecordBase {
  status: 'not_measured';
  reason: string;
  embedder?: EmbedderDescriptor;
}

export type BenchRecord = MeasuredRecord | NotMeasuredRecord;

function base(corpus: BenchCorpus, at: Date, commit: string | undefined): RecordBase {
  return {
    kind: RECORD_KIND,
    recordVersion: RECORD_VERSION,
    at: at.toISOString(),
    ...(commit === undefined ? {} : { commit }),
    corpus: {
      id: corpus.id,
      version: corpus.version,
      hash: corpusHash(corpus),
      articles: corpus.articles.length,
      questions: corpus.questions.length,
    },
    hitAt: HIT_AT,
  };
}

export function notMeasuredRecord(args: {
  corpus: BenchCorpus;
  reason: string;
  at: Date;
  commit?: string;
  embedder?: EmbedderDescriptor;
}): NotMeasuredRecord {
  return {
    ...base(args.corpus, args.at, args.commit),
    status: 'not_measured',
    reason: args.reason,
    ...(args.embedder === undefined ? {} : { embedder: args.embedder }),
  };
}

export function measuredRecord(args: {
  corpus: BenchCorpus;
  hits: RecordedHits;
  at: Date;
  commit?: string;
  embedder: EmbedderDescriptor;
  segmenter: string;
  durationMs: number;
}): MeasuredRecord {
  return {
    ...base(args.corpus, args.at, args.commit),
    status: 'measured',
    embedder: args.embedder,
    store: 'knowledge-turso',
    segmenter: args.segmenter,
    durationMs: args.durationMs,
    scores: scoreRecording(args.corpus, args.hits),
    hits: args.hits,
  };
}

/**
 * Score a recorded reading again from its hits, against `corpus`. Refused when
 * the reading was taken on another corpus; a `not_measured` reading has no
 * hits and answers no score.
 */
export function rescore(corpus: BenchCorpus, record: BenchRecord): ModeScore[] | undefined {
  if (record.kind !== RECORD_KIND) throw new Error(`knowledge-bench: not a ${RECORD_KIND} record`);
  const hash = corpusHash(corpus);
  if (record.corpus.hash !== hash) {
    throw new Error(
      `knowledge-bench: the reading was taken on corpus ${record.corpus.hash}, this corpus is ${hash} — readings of two corpora are not compared`,
    );
  }
  if (record.status !== 'measured') return undefined;
  return scoreRecording(corpus, record.hits);
}

/** One line per mode, for a terminal. */
export function summarize(record: BenchRecord): string {
  if (record.status === 'not_measured') return `knowledge-bench: NOT MEASURED — ${record.reason}`;
  const pct = (n: number) => `${(n * 100).toFixed(1)}%`;
  const lines = [
    `knowledge-bench: hit@${record.hitAt} on corpus ${record.corpus.id} v${record.corpus.version} ` +
      `(${record.corpus.questions} questions), embedder ${record.embedder.provider}` +
      `${record.embedder.model ? `/${record.embedder.model}` : ''}, segmenter ${record.segmenter}`,
  ];
  for (const s of record.scores) {
    const langs = Object.entries(s.byLang)
      .map(([k, t]) => `${k} ${t!.hits}/${t!.total}`)
      .join(', ');
    const kinds = Object.entries(s.byKind)
      .map(([k, t]) => `${k} ${t!.hits}/${t!.total}`)
      .join(', ');
    lines.push(`  ${s.mode.padEnd(7)} ${pct(s.hitAt3).padStart(6)}  ${s.hits}/${s.total}  (${langs}; ${kinds})`);
  }
  return lines.join('\n');
}
