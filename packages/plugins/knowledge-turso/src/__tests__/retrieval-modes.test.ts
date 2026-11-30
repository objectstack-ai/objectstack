// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The retrieval modes (ADR-0161, the dated note of 2026-11-30 under K8) on
 * libSQL: the capability report, the legs each mode writes into the ranking
 * statement, that `keyword` never calls the embedder nor reads the
 * approximate index, and the fusion's scores — `hybrid` bit-identical to the
 * fusion before modes existed, one leg `61 / (60 + rank)`. What each mode
 * answers is also the contract suite's (`contract.test.ts`).
 */

import { afterAll, describe, expect, it } from 'vitest';
import type { Client } from '@libsql/client';
import type { KnowledgeDocument, KnowledgeSource } from '@objectstack/spec/ai';
import type { AdapterContext } from '@objectstack/spec/contracts';
import { TursoKnowledgeAdapter } from '../index.js';
import { RETRIEVAL, RRF_K, fuse } from '../turso-adapter.js';
import { FakeEmbedder, storeOf } from './turso.testkit.js';

const source = (id: string): KnowledgeSource =>
  ({ name: id, label: id, adapter: 'under_test', source: { kind: 'object', object: 'article', content: ['body'] } }) as KnowledgeSource;
const FP = { fingerprint: 'fp-test:modes', recipeHash: 'rh-test:1' };
const ctx = (s: KnowledgeSource): AdapterContext => ({ source: s, reason: 'manual', index: FP });
const doc = (s: KnowledgeSource, n: string, content: string): KnowledgeDocument => {
  const id = `${s.name}:${n}`;
  return { id, sourceId: s.name, sourceRecordId: n, content, metadata: {}, chunks: [{ id: `${id}#0`, documentId: id, index: 0, content }] };
};

/** A client whose every executed statement's SQL is recorded. */
function recording(client: Client): { client: Client; sql: string[] } {
  const sql: string[] = [];
  const watched = new Proxy(client, {
    get(t, key) {
      const value = Reflect.get(t, key, t) as unknown;
      if (typeof value !== 'function') return value;
      const fn = (value as (...a: unknown[]) => unknown).bind(t);
      if (key === 'execute') {
        return (statement: unknown, ...rest: unknown[]) => {
          sql.push(typeof statement === 'string' ? statement : String((statement as { sql: unknown }).sql));
          return fn(statement, ...rest);
        };
      }
      return fn;
    },
  });
  return { client: watched, sql };
}

/** The ranking statements recorded since `from`: those that merge the legs. */
const rankings = (sql: string[], from: number) => sql.slice(from).filter((s) => s.includes('GROUP BY chunk_id'));

describe('knowledge-turso retrieval modes', () => {
  const store = storeOf('memory');
  afterAll(() => store.closeAll());

  async function seeded(opts: { vectorIndexThreshold?: number } = {}) {
    const s = source(`modes_${Math.random().toString(36).slice(2, 8)}`);
    const watched = recording(store.client());
    const embedder = new FakeEmbedder();
    const adapter = new TursoKnowledgeAdapter({ id: 'under_test', client: watched.client, embedder, ...opts });
    const docs = Array.from({ length: 50 }, (_, i) => doc(s, String(i).padStart(3, '0'), `granite quarry stone ${i} w${i % 7}x`));
    await adapter.beginBuild(ctx(s));
    await adapter.upsert(docs, ctx(s));
    await adapter.completeBuild(ctx(s));
    return { s, adapter, embedder, sql: watched.sql };
  }

  it('reports all three modes, hybrid by default', () => {
    const adapter = store.adapter();
    expect(adapter.capabilities.retrieval).toBe(RETRIEVAL);
    expect(RETRIEVAL).toEqual({ modes: ['vector', 'keyword', 'hybrid'], default: 'hybrid' });
  });

  it('hybrid writes both legs, and answers exactly what no mode answers', async () => {
    const { s, adapter, embedder, sql } = await seeded();
    const from = sql.length;
    const calls = embedder.calls;
    const hybrid = await adapter.search('granite w3x', { source: s, topK: 5, retrieval: { mode: 'hybrid' }, index: FP });
    const ranked = rankings(sql, from);
    expect(ranked).toHaveLength(1);
    expect(ranked[0]).toContain('vec AS (');
    expect(ranked[0]).toContain('kw AS');
    // The control for the vector case below: hybrid does write the keyword terms.
    expect(ranked[0]).toMatch(/\bMATCH\b/);
    expect(embedder.calls).toBe(calls + 1);
    expect(hybrid).toEqual(await adapter.search('granite w3x', { source: s, topK: 5, index: FP }));
  });

  it('vector writes the vector leg alone; the first hit scores 1', async () => {
    const { s, adapter, sql } = await seeded();
    const from = sql.length;
    const hits = await adapter.search('granite w3x', { source: s, topK: 5, retrieval: { mode: 'vector' }, index: FP });
    const ranked = rankings(sql, from);
    expect(ranked).toHaveLength(1);
    expect(ranked[0]).toContain('vec AS (');
    expect(ranked[0]).not.toContain('kw AS');
    // No keyword condition is written at all, not just left out of the fusion: on a
    // large table the keyword terms (LIKE, or the FTS5 match) are most of a search's cost.
    const written = sql.slice(from);
    expect(written.length).toBeGreaterThan(0);
    for (const q of written) {
      expect(q).not.toMatch(/\bLIKE\b/i);
      expect(q).not.toMatch(/\bMATCH\b/);
      expect(q).not.toContain('-fts');
    }
    expect(hits[0]?.score).toBe(1);
  });

  it('keyword writes the keyword leg alone, never calls the embedder, and ranks equal scores by chunk id', async () => {
    const { s, adapter, embedder, sql } = await seeded();
    const from = sql.length;
    const calls = embedder.calls;
    const hits = await adapter.search('granite', { source: s, topK: 5, retrieval: { mode: 'keyword' }, index: FP });
    const ranked = rankings(sql, from);
    expect(ranked).toHaveLength(1);
    expect(ranked[0]).not.toContain('vec AS (');
    expect(ranked[0]).toContain('kw AS');
    expect(embedder.calls).toBe(calls);
    // Every passage holds the one term equally: chunk id order, first scoring 1.
    expect(hits.map((h) => h.chunkId)).toEqual([...hits.map((h) => h.chunkId)].sort());
    expect(hits[0]?.score).toBe(1);
    // No term to match: nothing, and no passage read.
    const at = sql.length;
    expect(await adapter.search('  ', { source: s, topK: 5, retrieval: { mode: 'keyword' }, index: FP })).toEqual([]);
    expect(rankings(sql, at)).toHaveLength(0);
  });

  it('a mode it does not list is refused before anything is read or embedded', async () => {
    const { s, adapter, embedder, sql } = await seeded();
    const from = sql.length;
    const calls = embedder.calls;
    const refused = await adapter
      .search('granite w3x', { source: s, topK: 5, retrieval: { mode: 'rerank' as never }, index: FP })
      .catch((e: unknown) => e);
    expect(refused).toMatchObject({ code: 'VALIDATION_ERROR', status: 400 });
    expect(String((refused as Error).message)).toContain("does not run the retrieval mode 'rerank'");
    expect(embedder.calls).toBe(calls);
    expect(rankings(sql, from)).toEqual([]);
  });

  it('keyword never reads the approximate index of a generation that has one', async () => {
    const { s, adapter, sql } = await seeded({ vectorIndexThreshold: 40 });
    const from = sql.length;
    await adapter.search('granite', { source: s, topK: 5, retrieval: { mode: 'keyword' }, index: FP });
    expect(sql.slice(from).some((q) => q.includes('vector1bit('))).toBe(false);
    const at = sql.length;
    await adapter.search('granite', { source: s, topK: 5, retrieval: { mode: 'vector' }, index: FP });
    expect(sql.slice(at).some((q) => q.includes('vector1bit('))).toBe(true);
  });
});

describe('knowledge-turso fusion under the retrieval modes', () => {
  type Row = { chunk_id: string; vpos: number | null; kpos: number | null };

  /** The fusion's score as it stood before retrieval modes existed: the hybrid pin's reference. */
  const before = (row: Row): number => {
    const best = 2 / (RRF_K + 1);
    const leg = (pos: unknown) => (pos === null || pos === undefined ? 0 : 1 / (RRF_K + Number(pos)));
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
    const rows: Row[] = Array.from({ length: 50 }, (_, i) => ({ chunk_id: `c${String(i + 1).padStart(3, '0')}`, vpos: null, kpos: i + 1 }));
    const fused = fuse(rows, 50, 1);
    expect(fused[0]?.score).toBe(1);
    for (const { row, score } of fused) expect(score).toBeCloseTo(61 / (60 + Number(row.kpos)), 12);
    for (let i = 1; i < fused.length; i++) expect(fused[i - 1]!.score).toBeGreaterThan(fused[i]!.score);
  });
});
