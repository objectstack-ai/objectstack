// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The benchmark's run: index the fixed corpus through the platform's own
 * retrieval path, ask every question in every mode, and record what came back.
 *
 * The path is the one a deployment serves: the knowledge service
 * (`@objectstack/service-knowledge`) over the libSQL store
 * (`@objectstack/knowledge-turso`, the store the `knowledge` capability mounts
 * off PostgreSQL), with the kernel's segmenter (`@objectstack/service-segmenter`)
 * cutting keyword terms, as the `knowledge` token composes them. The store
 * lives in a `:memory:` libSQL database that the run closes, so nothing
 * outlives it. The corpus's articles are the rows of one object source; one
 * source is registered per retrieval mode, each declaring its mode, and every
 * search asks for the top {@link HIT_AT} RECORDS (`granularity: 'record'`) as
 * the system identity.
 *
 * The embedder is the caller's. One question or passage is embedded once per
 * run however many modes read it (an in-run memo); `keyword` embeds no query.
 *
 * This module does not score. It answers the recorded hits, which
 * `record.ts` scores, so CI tests the scorer without an embedder.
 */

import { createClient } from '@libsql/client';
import type { KnowledgeSource } from '@objectstack/spec/ai';
import type { IDataEngine, IEmbedder, ISegmenterService } from '@objectstack/spec/contracts';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import { KnowledgeService, type KnowledgeLogger } from '@objectstack/service-knowledge';
import { TursoKnowledgeAdapter } from '@objectstack/knowledge-turso';
import type { BenchCorpus } from './corpus.js';
import { BENCH_MODES, HIT_AT, type BenchMode, type RecordedHits } from './score.js';

/** The object the corpus's articles are rows of. */
export const ARTICLE_OBJECT = 'bench_article';

const ADAPTER_ID = 'bench_turso';

const SYSTEM = { positions: [], permissions: [], systemPermissions: [], isSystem: true } as unknown as ExecutionContext;

type Row = Record<string, unknown>;

/**
 * A read-only data engine holding `rows` as the records of `object`, and no
 * record of any other object (`sys_search_term` reads empty: the run uses no
 * administrator search words). Serves the service's paged walk: equality,
 * `$gt`, `$in`, `$and`, id order and a limit.
 */
export function rowsEngine(object: string, rows: readonly Row[]): IDataEngine {
  const matches = (row: Row, where: Row | undefined): boolean => {
    for (const [key, value] of Object.entries(where ?? {})) {
      if (key === '$and') {
        if (!(value as Row[]).every((c) => matches(row, c))) return false;
        continue;
      }
      if (value !== null && typeof value === 'object') {
        const v = value as { $gt?: unknown; $in?: unknown[] };
        if (v.$in !== undefined && !v.$in.map(String).includes(String(row[key]))) return false;
        if (v.$gt !== undefined && !(String(row[key]) > String(v.$gt))) return false;
        continue;
      }
      if (row[key] !== value) return false;
    }
    return true;
  };
  const of = (name: string): readonly Row[] => (name === object ? rows : []);
  return {
    find: async (name: string, query?: { where?: Row; limit?: number }) =>
      of(name)
        .filter((r) => matches(r, query?.where))
        .sort((a, b) => (String(a.id) < String(b.id) ? -1 : String(a.id) > String(b.id) ? 1 : 0))
        .slice(0, typeof query?.limit === 'number' ? query.limit : undefined)
        .map((r) => ({ ...r })),
    findOne: async (name: string, query?: { where?: Row }) => {
      const found = of(name).find((r) => matches(r, query?.where));
      return found === undefined ? null : { ...found };
    },
    count: async (name: string, query?: { where?: Row }) => of(name).filter((r) => matches(r, query?.where)).length,
  } as unknown as IDataEngine;
}

/**
 * `inner`, embedding each distinct text once per run: three sources over one
 * corpus, and one question asked in two modes that embed, cost one request
 * per text. The vectors are the inner embedder's, unchanged.
 */
export function memoEmbedder(inner: IEmbedder): IEmbedder & { requested: number } {
  const memo = new Map<string, number[]>();
  const wrapper = {
    requested: 0,
    get id() {
      return inner.id;
    },
    get dimensions() {
      return inner.dimensions;
    },
    get model() {
      return inner.model;
    },
    get maxInputTokens() {
      return inner.maxInputTokens;
    },
    async embed(texts: string[]): Promise<number[][]> {
      const missing = [...new Set(texts.filter((t) => !memo.has(t)))];
      if (missing.length > 0) {
        wrapper.requested += missing.length;
        const vectors = await inner.embed(missing);
        if (vectors.length !== missing.length) {
          throw new Error(`knowledge-bench: the embedder answered ${vectors.length} vectors for ${missing.length} texts`);
        }
        missing.forEach((t, i) => memo.set(t, vectors[i]));
      }
      return texts.map((t) => memo.get(t)!);
    },
  };
  return wrapper;
}

export function sourceFor(mode: BenchMode): KnowledgeSource {
  return {
    name: `bench_${mode}`,
    label: `Knowledge bench (${mode})`,
    adapter: ADAPTER_ID,
    source: {
      kind: 'object',
      object: ARTICLE_OBJECT,
      content: ['title', 'body'],
      metadataFields: ['lang'],
      retrieval: { mode },
    },
  } as KnowledgeSource;
}

export interface RecordHitsOptions {
  corpus: BenchCorpus;
  embedder: IEmbedder;
  /** The segmenter the service cuts keyword terms with; absent, each store cuts by `keywordTerms`. */
  segmenter?: ISegmenterService;
  modes?: readonly BenchMode[];
  /** Where the service's `warn`/`error` lines go. @default silent */
  logger?: KnowledgeLogger;
}

export interface RecordedRun {
  hits: RecordedHits;
  /** The embedder's model and width as the store read them. */
  embedding: { model?: string; dimensions: number };
  /** Distinct texts sent to the embedder. */
  embedded: number;
}

/**
 * Index the corpus once per mode and record every question's top
 * {@link HIT_AT} articles. Throws when a source does not index every article,
 * or a search is refused: a partial run is never recorded.
 */
export async function recordHits(opts: RecordHitsOptions): Promise<RecordedRun> {
  const modes = opts.modes ?? BENCH_MODES;
  const embedder = memoEmbedder(opts.embedder);
  const rows = opts.corpus.articles.map((a) => ({ id: a.id, title: a.title, body: a.body, lang: a.lang }));
  const client = createClient({ url: ':memory:' });
  try {
    const adapter = new TursoKnowledgeAdapter({ id: ADAPTER_ID, client, embedder });
    const segmenter = opts.segmenter;
    const service = new KnowledgeService({
      dataEngine: rowsEngine(ARTICLE_OBJECT, rows),
      logger: opts.logger ?? { warn: () => undefined },
      ...(segmenter === undefined ? {} : { resolveSegmenter: () => segmenter }),
    });
    service.registerAdapter(ADAPTER_ID, adapter);

    const hits: RecordedHits = {};
    for (const mode of modes) {
      const source = sourceFor(mode);
      service.registerSource(source);
      const built = await service.reindexSource(source.name);
      if (!built.ok || built.indexed !== rows.length) {
        throw new Error(
          `knowledge-bench: source '${source.name}' indexed ${built.indexed} of ${rows.length} articles` +
            `${built.message ? ` (${built.message})` : ''}`,
        );
      }
      const answers: Record<string, string[]> = {};
      for (const q of opts.corpus.questions) {
        const found = await service.search(q.question, {
          sourceIds: [source.name],
          topK: HIT_AT,
          granularity: 'record',
          executionContext: SYSTEM,
        });
        answers[q.id] = found.map((h) => String(h.sourceRecordId ?? h.documentId));
      }
      hits[mode] = answers;
    }
    return {
      hits,
      embedding: {
        dimensions: embedder.dimensions,
        ...(embedder.model === undefined ? {} : { model: embedder.model }),
      },
      embedded: embedder.requested,
    };
  } finally {
    client.close();
  }
}
