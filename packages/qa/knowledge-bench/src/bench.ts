// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * One benchmark run, from the environment to a reading: resolve the
 * operator's embedder, run the corpus through the platform's retrieval path
 * (`run.ts`), and score the recorded hits (`record.ts`).
 *
 * Every way a run can end writes a reading, and only one of them has scores:
 *
 * | the run                                   | reading        | exit |
 * |:------------------------------------------|:---------------|:-----|
 * | measured every mode                       | `measured`     | 0    |
 * | no embedder configured                    | `not_measured` | 0    |
 * | an `OS_AI_EMBEDDER_*` value does not hold | `not_measured` | 2    |
 * | the embedder or the store failed          | `not_measured` | 1    |
 *
 * The embedder's key never reaches a reading: the descriptor carries provider,
 * model, width and endpoint host, and a failure's text has the key cut out.
 */

import { createEmbedderFromSettings, OLLAMA_STAND_IN_API_KEY } from '@objectstack/embedder-openai';
import type { IEmbedder, ISegmenterService, SegmenterStatus } from '@objectstack/spec/contracts';
import { createSegmenterService } from '@objectstack/service-segmenter';
import { loadCorpus, type BenchCorpus } from './corpus.js';
import { describeEmbedder, resolveEmbedderConfig, type EmbedderConfig } from './embedder-config.js';
import { measuredRecord, notMeasuredRecord, type BenchRecord } from './record.js';
import { recordHits } from './run.js';

/**
 * The embedder the platform builds from the same settings: the knowledge
 * service's boot builds it with this same builder from the same resolver's
 * output (`@objectstack/embedder-openai`).
 */
export function buildEmbedder(config: EmbedderConfig): IEmbedder {
  return createEmbedderFromSettings(config);
}

/**
 * Cut the key out of text bound for a reading. The Ollama stand-in key is no
 * secret, and cutting it would blank the word "ollama" in every error.
 */
export function redactKey(apiKey: string, text: string): string {
  if (apiKey === OLLAMA_STAND_IN_API_KEY || apiKey.length < 4) return text;
  return text.split(apiKey).join('[redacted]');
}

function segmenterLabel(status: SegmenterStatus): string {
  return status.engine === 'dictionary'
    ? `dictionary:${status.segmenter ?? 'unknown'}`
    : `sliding_window:${status.fallbackReason ?? 'unknown'}`;
}

export interface RunBenchOptions {
  env: Record<string, string | undefined>;
  corpus?: BenchCorpus;
  commit?: string;
  now?: () => Date;
  /** Tests hand in a fixed embedder; the default builds the operator's. */
  makeEmbedder?: (config: EmbedderConfig) => IEmbedder;
  /** Tests hand in their own; the default is the kernel's segmenter, jieba when installed. */
  makeSegmenter?: () => Promise<ISegmenterService>;
  /** Where the knowledge service's warn/error lines go. */
  onServiceLine?: (line: string) => void;
}

export async function runBench(opts: RunBenchOptions): Promise<{ record: BenchRecord; exit: 0 | 1 | 2 }> {
  const corpus = opts.corpus ?? loadCorpus();
  const now = opts.now ?? (() => new Date());
  const commit = opts.commit;
  const resolved = resolveEmbedderConfig(opts.env);
  if (resolved.kind === 'unconfigured') {
    return {
      record: notMeasuredRecord({ corpus, reason: resolved.reason, at: now(), commit }),
      exit: resolved.misconfigured ? 2 : 0,
    };
  }
  const { config } = resolved;
  const redact = (text: string) => redactKey(config.apiKey, text);
  const started = Date.now();
  try {
    const segmenter = await (opts.makeSegmenter ?? (() => createSegmenterService()))();
    const line = (m: string) => opts.onServiceLine?.(redact(m));
    const run = await recordHits({
      corpus,
      embedder: (opts.makeEmbedder ?? buildEmbedder)(config),
      segmenter,
      logger: { warn: line, error: line },
    });
    return {
      record: measuredRecord({
        corpus,
        hits: run.hits,
        at: now(),
        commit,
        embedder: describeEmbedder(config, run.embedding),
        segmenter: segmenterLabel(segmenter.status()),
        durationMs: Date.now() - started,
      }),
      exit: 0,
    };
  } catch (err) {
    return {
      record: notMeasuredRecord({
        corpus,
        reason: `the run failed: ${redact(err instanceof Error ? err.message : String(err))}`,
        at: now(),
        commit,
        embedder: describeEmbedder(config),
      }),
      exit: 1,
    };
  }
}
