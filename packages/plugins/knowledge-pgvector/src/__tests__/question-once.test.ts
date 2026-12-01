// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The question of a search is embedded at most once for this adapter instance
 * (ADR-0161, the dated note of 2026-12-01 under K8), through a real
 * `KnowledgeService` and without a database: a fake pool answers the store's
 * statements. The service hands every `search` call one function as
 * `queryVector`; the adapter calls it where it embeds the query, after its own
 * refusals, so a source it refuses costs no embedding call and answers its own
 * refusal. Call counts only, never a duration.
 */

import { describe, expect, it } from 'vitest';
import type { AdapterSearchOptions, IDataEngine } from '@objectstack/spec/contracts';
import type { KnowledgeSource } from '@objectstack/spec/ai';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import { KnowledgeService } from '@objectstack/service-knowledge';
import { PgvectorKnowledgeAdapter, type PgClientLike, type PgPoolLike } from '../index.js';
import { FakeEmbedder } from './live-pg.testkit.js';

const SYSTEM = { positions: [], permissions: [], systemPermissions: [], isSystem: true } as unknown as ExecutionContext;
const DIMS = 384;

const sourceOf = (name: string, extra: Record<string, unknown> = {}): KnowledgeSource =>
  ({
    name,
    label: name,
    adapter: 'pgvector',
    source: { kind: 'object', object: 'clause', content: ['body'], ...extra },
  }) as KnowledgeSource;

/**
 * A store with one active generation per source, held under `fingerprint`
 * (absent: the one the service searches with), whose ranking statement answers
 * 60 passages of one record, so a record-level search refills.
 */
function fakePool(fingerprint?: string): { pool: PgPoolLike; searched: { fingerprint?: string } } {
  const searched: { fingerprint?: string } = {};
  const answer = async <R>(text: string): Promise<{ rows: R[] }> => {
    if (text.includes('FROM pg_extension')) return { rows: [{ schema: 'public', version: '0.8.7' }] as R[] };
    if (text.includes('to_regclass')) return { rows: [{ present: 'x' }] as R[] };
    if (/SELECT generation, fingerprint, recipe_hash, dim, state FROM/.test(text)) {
      return { rows: [{ generation: 1, fingerprint: fingerprint ?? searched.fingerprint ?? null, recipe_hash: null, dim: DIMS, state: 'active' }] as R[] };
    }
    if (text.includes('GROUP BY chunk_id')) {
      return {
        rows: Array.from({ length: 60 }, (_, i) => ({
          chunk_id: `ch_${i}`,
          document_id: 'doc_0',
          source_record_id: 'rec_0',
          content: `passage ${i}`,
          title: null,
          metadata: {},
          doc_hash: null,
          heading_path: null,
          vpos: i + 1,
          kpos: null,
        })) as R[],
      };
    }
    return { rows: [] as R[] };
  };
  const client = (): PgClientLike => ({ query: answer, release: () => undefined });
  return { pool: { query: answer, connect: async () => client() }, searched };
}

/** The service's reads: every record it asks for by id exists. */
const engine = {
  find: async (_object: string, query: { where?: { id?: { $in?: string[] } } }) =>
    (query?.where?.id?.$in ?? []).map((id) => ({ id })),
  findOne: async () => null,
} as unknown as IDataEngine;

function setup(opts: { fingerprint?: string; sources?: KnowledgeSource[] } = {}) {
  const store = fakePool(opts.fingerprint);
  const embedder = new FakeEmbedder(DIMS);
  const adapter = new PgvectorKnowledgeAdapter({ id: 'pgvector', pool: store.pool, embedder });
  const searches: AdapterSearchOptions[] = [];
  const search = adapter.search.bind(adapter);
  adapter.search = async (query, searchOpts) => {
    searches.push(searchOpts);
    store.searched.fingerprint = searchOpts.index?.fingerprint;
    return search(query, searchOpts);
  };
  const svc = new KnowledgeService({ dataEngine: engine });
  svc.registerAdapter('pgvector', adapter);
  for (const s of opts.sources ?? [sourceOf('clauses')]) svc.registerSource(s);
  return { svc, embedder, searches };
}

/** From now on every embedding call of `embedder` fails, and is still counted. */
function failing(embedder: FakeEmbedder): void {
  embedder.embed = async () => {
    embedder.calls += 1;
    throw new Error('embedder down at http://10.0.0.7:11434');
  };
}

const refilled = { topK: 5, granularity: 'record' as const, executionContext: SYSTEM };

describe('knowledge-pgvector through KnowledgeService: the question is embedded at most once a search', () => {
  it('a refilled search calls the adapter twice, both handed one function, and the embedder once', async () => {
    const { svc, embedder, searches } = setup();
    await svc.search('leave policy', refilled);
    expect(searches.map((o) => o.topK)).toEqual([25, 100]);
    expect(typeof searches[0]!.queryVector).toBe('function');
    expect(searches[1]!.queryVector).toBe(searches[0]!.queryVector);
    expect(embedder.calls).toBe(1);
  });

  it('a refilled search over two sources of one instance: four adapter calls, one embedding call', async () => {
    const { svc, embedder, searches } = setup({ sources: [sourceOf('one'), sourceOf('two')] });
    await svc.search('leave policy', refilled);
    expect(searches.map((o) => o.source.name).sort()).toEqual(['one', 'one', 'two', 'two']);
    expect(embedder.calls).toBe(1);
  });

  it('a keyword search embeds nothing, on either round', async () => {
    const { svc, embedder, searches } = setup({ sources: [sourceOf('clauses', { retrieval: { mode: 'keyword' } })] });
    await svc.search('leave policy', refilled);
    expect(searches).toHaveLength(2);
    expect(embedder.calls).toBe(0);
  });

  it('a source that needs a rebuild, behind an embedder that fails, answers KNOWLEDGE_REBUILD_REQUIRED 409 with 0 embedder calls', async () => {
    // The index holds another fingerprint than the one the service searches with.
    const { svc, embedder, searches } = setup({ fingerprint: 'fp-built-under-another-model' });
    failing(embedder);
    const refused = await svc.searchWithRefusals('leave policy', { topK: 5, executionContext: SYSTEM }).catch((e: unknown) => e);
    expect(refused).toMatchObject({ code: 'KNOWLEDGE_REBUILD_REQUIRED', status: 409 });
    expect(searches).toHaveLength(1);
    expect(embedder.calls).toBe(0);
  });

  it('the control: the same failing embedder behind a healthy source is called once and refuses it 503', async () => {
    const { svc, embedder } = setup();
    failing(embedder);
    const refused = await svc.searchWithRefusals('leave policy', { topK: 5, executionContext: SYSTEM }).catch((e: unknown) => e);
    expect(refused).toMatchObject({ code: 'SERVICE_UNAVAILABLE', status: 503 });
    expect(embedder.calls).toBe(1);
  });
});
