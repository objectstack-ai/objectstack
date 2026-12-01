// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The retrieval modes (ADR-0161, the dated note of 2026-11-30 under K8), without
 * a database: the capability report, the legs each mode writes into the
 * ranking statement, that `keyword` never calls the embedder, and the
 * fusion's scores — `hybrid` bit-identical to the fusion before modes
 * existed, one leg `61 / (60 + rank)`. The behaviour against a real
 * PostgreSQL is the contract suite's (`contract.live-postgres.test.ts`).
 */

import { describe, expect, it } from 'vitest';
import type { KnowledgeSource } from '@objectstack/spec/ai';
import { PgvectorKnowledgeAdapter, type PgClientLike, type PgPoolLike } from '../index.js';
import { RETRIEVAL, RRF_K, fuse } from '../pgvector-adapter.js';
import { FakeEmbedder } from './live-pg.testkit.js';

const source = { name: 'modes', label: 'modes', adapter: 'pgvector', source: { kind: 'object', object: 'a', content: ['b'] } } as KnowledgeSource;

/** A store with one active generation whose ranking statement is recorded and answers nothing. */
function recordingPool(): { pool: PgPoolLike; rankings: string[]; statements: string[] } {
  const rankings: string[] = [];
  const statements: string[] = [];
  const answer = async <R>(text: string): Promise<{ rows: R[] }> => {
    statements.push(text);
    if (text.includes('FROM pg_extension')) return { rows: [{ schema: 'public', version: '0.8.0' }] as R[] };
    if (text.includes('to_regclass')) return { rows: [{ present: 'x' }] as R[] };
    if (/SELECT generation, fingerprint, recipe_hash, dim, state FROM/.test(text)) {
      return { rows: [{ generation: 1, fingerprint: 'fp', recipe_hash: 'rh', dim: 384, state: 'active' }] as R[] };
    }
    if (text.includes('GROUP BY chunk_id')) rankings.push(text);
    return { rows: [] as R[] };
  };
  const client = (): PgClientLike => ({ query: answer, release: () => undefined });
  return { pool: { query: answer, connect: async () => client() }, rankings, statements };
}

async function searched(mode: 'vector' | 'keyword' | 'hybrid' | undefined, query = 'granite quarry') {
  return searchedRaw(mode, query);
}

async function searchedRaw(mode: string | undefined, query = 'granite quarry') {
  const store = recordingPool();
  const embedder = new FakeEmbedder();
  const adapter = new PgvectorKnowledgeAdapter({ pool: store.pool, embedder });
  const hits = await adapter.search(query, {
    source,
    topK: 5,
    index: { fingerprint: 'fp' },
    ...(mode === undefined ? {} : { retrieval: { mode: mode as 'hybrid' } }),
  });
  return { hits, embedder, rankings: store.rankings, statements: store.statements };
}

describe('knowledge-pgvector retrieval modes', () => {
  it('reports all three modes, hybrid by default', () => {
    const adapter = new PgvectorKnowledgeAdapter({ pool: recordingPool().pool, embedder: new FakeEmbedder() });
    expect(adapter.capabilities.retrieval).toBe(RETRIEVAL);
    expect(RETRIEVAL).toEqual({ modes: ['vector', 'keyword', 'hybrid'], default: 'hybrid' });
  });

  it('hybrid, and no mode, write both legs into the statement', async () => {
    for (const mode of ['hybrid', undefined] as const) {
      const { rankings, embedder } = await searched(mode);
      expect(rankings).toHaveLength(1);
      expect(rankings[0]).toContain('vec AS (');
      expect(rankings[0]).toContain('kw AS (');
      expect(embedder.calls).toBe(1);
    }
  });

  it('vector writes the vector leg alone', async () => {
    const { rankings, embedder } = await searched('vector');
    expect(rankings).toHaveLength(1);
    expect(rankings[0]).toContain('vec AS (');
    expect(rankings[0]).not.toContain('kw AS (');
    expect(embedder.calls).toBe(1);
  });

  it('vector writes no keyword condition into any statement, not just none into the fusion', async () => {
    // Measured on PG17 + pgvector 0.8.7 over 59,949 clauses: the keyword terms (sixteen
    // LIKEs over every row in scope) were most of a hybrid statement's cost.
    const hybrid = await searched('hybrid', 'granite quarry w3x 出差');
    expect(hybrid.rankings[0]).toMatch(/\bI?LIKE\b/);
    const { statements } = await searched('vector', 'granite quarry w3x 出差');
    expect(statements.length).toBeGreaterThan(0);
    for (const text of statements) {
      expect(text).not.toMatch(/\bI?LIKE\b/);
      expect(text).not.toMatch(/tsquery|@@/);
    }
  });

  it('keyword writes the keyword leg alone and never calls the embedder', async () => {
    const { rankings, embedder } = await searched('keyword');
    expect(rankings).toHaveLength(1);
    expect(rankings[0]).not.toContain('vec AS (');
    expect(rankings[0]).toContain('kw AS (');
    // Equal keyword scores fall to the chunk id: the candidates carry no distance.
    expect(rankings[0]).toContain('0 AS distance');
    expect(embedder.calls).toBe(0);
  });

  it('a mode it does not list is refused before anything is embedded or ranked', async () => {
    const refused = await searchedRaw('rerank').catch((e: unknown) => e);
    expect(refused).toMatchObject({ code: 'VALIDATION_ERROR', status: 400 });
    expect(String((refused as Error).message)).toContain("does not run the retrieval mode 'rerank'");
  });

  it('keyword with no term to match answers nothing and reads no passage', async () => {
    const { hits, rankings, embedder } = await searched('keyword', '  ');
    expect(hits).toEqual([]);
    expect(rankings).toHaveLength(0);
    expect(embedder.calls).toBe(0);
  });
});

describe('knowledge-pgvector: a question vector the service hands', () => {
  /** {@link recordingPool}, keeping the parameters of each ranking statement. */
  function paramPool(): { pool: PgPoolLike; rankingParams: unknown[][] } {
    const rankingParams: unknown[][] = [];
    const { pool } = recordingPool();
    const answer = async <R>(text: string, params?: unknown[]): Promise<{ rows: R[] }> => {
      if (text.includes('GROUP BY chunk_id')) rankingParams.push(params ?? []);
      return pool.query<R>(text, params);
    };
    const client = (): PgClientLike => ({ query: answer, release: () => undefined });
    return { pool: { query: answer, connect: async () => client() }, rankingParams };
  }

  it('embedQuery embeds the query as search does: the query prefix, then the query', async () => {
    const embedder = new FakeEmbedder();
    const adapter = new PgvectorKnowledgeAdapter({ pool: paramPool().pool, embedder, queryPrefix: 'query: ' });
    const vector = await adapter.embedQuery('granite quarry');
    expect(embedder.texts).toEqual(['query: granite quarry']);
    expect(vector).toHaveLength(embedder.dimensions);
  });

  it('a handed queryVector is asked once, its answer is the one bound into the ranking, and the embedder is not called', async () => {
    const store = paramPool();
    const embedder = new FakeEmbedder();
    const adapter = new PgvectorKnowledgeAdapter({ pool: store.pool, embedder });
    const handed = await new FakeEmbedder().embed(['basalt column']).then(([v]) => v!);
    let asked = 0;
    const queryVector = async (): Promise<readonly number[]> => {
      asked += 1;
      return handed;
    };
    await adapter.search('granite quarry', { source, topK: 5, index: { fingerprint: 'fp' }, queryVector });
    expect(asked).toBe(1);
    expect(embedder.calls).toBe(0);
    expect(store.rankingParams).toHaveLength(1);
    expect(store.rankingParams[0]).toContain(`[${handed.join(',')}]`);
    // The control: without one, the query is embedded once.
    await adapter.search('granite quarry', { source, topK: 5, index: { fingerprint: 'fp' } });
    expect(embedder.calls).toBe(1);
  });

  it('a handed queryVector of another width is refused, as a vector the embedder answered is', async () => {
    const adapter = new PgvectorKnowledgeAdapter({ pool: paramPool().pool, embedder: new FakeEmbedder() });
    const refused = await adapter
      .search('granite', { source, topK: 5, index: { fingerprint: 'fp' }, queryVector: async () => [1, 0] })
      .catch((e: unknown) => e);
    expect(String((refused as Error).message)).toContain('2-wide query vector');
  });
});

describe('knowledge-pgvector fusion under the retrieval modes', () => {
  type Row = { chunk_id: string; vpos: number | null; kpos: number | null };

  /** The fusion's score as it stood before retrieval modes existed: the hybrid pin's reference. */
  const before = (row: Row): number => {
    const best = 2 / (RRF_K + 1);
    const leg = (pos: number | null) => (pos === null ? 0 : 1 / (RRF_K + Number(pos)));
    return (leg(row.vpos) + leg(row.kpos)) / best;
  };

  it('hybrid is bit-identical to the fusion before modes, for every pair of ranks up to 200', () => {
    const ranks: Array<number | null> = [null, ...Array.from({ length: 200 }, (_, i) => i + 1)];
    const rows: Row[] = [];
    for (const vpos of ranks) for (const kpos of ranks) if (vpos !== null || kpos !== null) rows.push({ chunk_id: `${vpos}:${kpos}`, vpos, kpos });
    const fused = fuse(rows, rows.length, 2);
    expect(fused).toHaveLength(rows.length);
    let differing = 0;
    for (const { row, score } of fused) if (!Object.is(score, before(row))) differing += 1;
    expect(differing).toBe(0);
  });

  it('one leg scores 61 / (60 + rank): the first is 1, and scores fall with rank', () => {
    const rows: Row[] = Array.from({ length: 50 }, (_, i) => ({ chunk_id: `c${String(i + 1).padStart(3, '0')}`, vpos: i + 1, kpos: null }));
    const fused = fuse(rows, 50, 1);
    expect(fused[0]?.score).toBe(1);
    for (const { row, score } of fused) expect(score).toBeCloseTo(61 / (60 + Number(row.vpos)), 12);
    for (let i = 1; i < fused.length; i++) expect(fused[i - 1]!.score).toBeGreaterThan(fused[i]!.score);
  });
});
