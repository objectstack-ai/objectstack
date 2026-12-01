// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

// The question of one search is embedded at most once for each adapter
// instance (ADR-0161, the dated note of 2026-12-01 under K8). The service
// hands every `search` call to an instance that has `embedQuery` one function
// for the whole search, `queryVector`; its first call asks `embedQuery`, every
// later call answers the same promise, a rejected one too. The service judges
// nothing about a call and reads no vector: the adapter asks where it embeds,
// after its own refusals, so a refused source and a `keyword` search cost no
// embedding call. An adapter without `embedQuery` is handed nothing.

import { describe, it, expect, vi } from 'vitest';
import { KnowledgeService, SEARCH_FIRST_ROUND_FACTOR } from '../knowledge-service.js';
import type { AdapterSearchOptions, IKnowledgeAdapter } from '@objectstack/spec/contracts';
import type { KnowledgeHit, KnowledgeRetrievalMode, KnowledgeSource, ObjectKnowledgeSource } from '@objectstack/spec/ai';

const SYSTEM = { positions: [], permissions: [], isSystem: true };
const TOP_K = 3;
const VECTOR = [0.6, 0.8];
const REBUILD = Object.assign(new Error("Knowledge source 'stale' needs a rebuild."), { code: 'KNOWLEDGE_REBUILD_REQUIRED', status: 409 });

function source(name: string, adapter: string, mode?: KnowledgeRetrievalMode): KnowledgeSource {
  return {
    name,
    label: name,
    adapter,
    source: {
      kind: 'object',
      object: 'task',
      content: ['title'],
      metadataFields: ['status'],
      ...(mode === undefined ? {} : { retrieval: { mode } }),
    } as ObjectKnowledgeSource,
  };
}

function hit(sourceId: string, record: string, n: number): KnowledgeHit {
  return { chunkId: `${sourceId}:${record}#${n}`, documentId: `${sourceId}:${record}`, sourceId, sourceRecordId: record, score: 1 - n / 1000, snippet: 'ok' };
}

/**
 * An adapter shaped as the two stores are: its `search` first answers what it
 * decides without a vector (nothing to rank, a source it refuses, `keyword`),
 * then takes the question's vector where it embeds, from `queryVector` when
 * handed one, else from its own embed (counted by `embeds`). Every search
 * fills its ask with passages of one record, so a record-level search refills.
 */
function adapter(id: string, opts: { embedQuery?: IKnowledgeAdapter['embedQuery']; refuses?: string[] } = {}) {
  const seen: AdapterSearchOptions[] = [];
  const answered: Array<readonly number[]> = [];
  let embeds = 0;
  const search = vi.fn(async (_query: string, o: AdapterSearchOptions) => {
    seen.push(o);
    if (o.organizationIds?.length === 0) return [];
    if (o.scope !== undefined && !o.scope.some((term) => term.ids.length > 0)) return [];
    if (opts.refuses?.includes(o.source.name)) throw REBUILD;
    if (o.retrieval?.mode !== 'keyword') {
      if (o.queryVector === undefined) embeds += 1;
      else answered.push(await o.queryVector());
    }
    return Array.from({ length: o.topK }, (_, n) => hit(o.source.name, 'r0', n));
  });
  const embedQuery = opts.embedQuery === undefined ? undefined : vi.fn(opts.embedQuery);
  const a: IKnowledgeAdapter = {
    id,
    capabilities: { retrieval: { modes: ['vector', 'keyword', 'hybrid'], default: 'hybrid' } },
    upsert: vi.fn(async () => undefined),
    delete: vi.fn(async () => undefined),
    search,
    ...(embedQuery === undefined ? {} : { embedQuery }),
  };
  return { adapter: a, search, embedQuery, seen, answered, embeds: () => embeds };
}

function setup(adapters: IKnowledgeAdapter[], sources: KnowledgeSource[]) {
  const logger = { debug: vi.fn(), warn: vi.fn(), error: vi.fn() };
  const svc = new KnowledgeService({ logger: logger as never });
  for (const a of adapters) svc.registerAdapter(a.id, a);
  for (const s of sources) svc.registerSource(s);
  return { svc, logger };
}

const refilled = { granularity: 'record' as const, topK: TOP_K, executionContext: SYSTEM };

describe('knowledge search: the question is embedded at most once for each adapter instance', () => {
  it('a refilled search: both rounds are handed one function, and embedQuery is called once', async () => {
    const store = adapter('vec', { embedQuery: async () => [...VECTOR] });
    const { svc } = setup([store.adapter], [source('s1', 'vec')]);
    await svc.searchWithRefusals('what is due', refilled);
    // The refill ran: the second round asked for more than the first.
    expect(store.seen.map((o) => o.topK)).toEqual([TOP_K * SEARCH_FIRST_ROUND_FACTOR, expect.any(Number)]);
    expect(store.seen[1]!.topK).toBeGreaterThan(store.seen[0]!.topK);
    expect(typeof store.seen[0]!.queryVector).toBe('function');
    expect(store.seen[1]!.queryVector).toBe(store.seen[0]!.queryVector);
    expect(store.embedQuery).toHaveBeenCalledTimes(1);
    expect(store.embedQuery).toHaveBeenCalledWith('what is due');
    expect(store.answered).toEqual([VECTOR, VECTOR]);
    expect(store.embeds()).toBe(0);
  });

  it('two sources of one instance, both refilled: one function for all four calls, embedQuery once', async () => {
    const store = adapter('vec', { embedQuery: async () => [...VECTOR] });
    const { svc } = setup([store.adapter], [source('s1', 'vec'), source('s2', 'vec')]);
    await svc.searchWithRefusals('what is due', refilled);
    expect(store.seen).toHaveLength(4);
    expect(new Set(store.seen.map((o) => o.queryVector)).size).toBe(1);
    expect(store.embedQuery).toHaveBeenCalledTimes(1);
  });

  it('the function answers the same promise on every call of the search', async () => {
    let resolve!: (v: number[]) => void;
    const store = adapter('vec', { embedQuery: () => new Promise<number[]>((r) => (resolve = r)) });
    const { svc } = setup([store.adapter], [source('s1', 'vec')]);
    store.search.mockImplementationOnce(async (_q, o) => {
      const first = o.queryVector!();
      expect(o.queryVector!()).toBe(first);
      resolve([...VECTOR]);
      expect(await first).toEqual(VECTOR);
      return [];
    });
    await svc.searchWithRefusals('what is due', { executionContext: SYSTEM });
    expect(store.embedQuery).toHaveBeenCalledTimes(1);
  });

  it('two instances: each is handed its own function and embeds the question once, its own way', async () => {
    const one = adapter('one', { embedQuery: async () => [1, 0] });
    const two = adapter('two', { embedQuery: async () => [0, 1] });
    const { svc } = setup([one.adapter, two.adapter], [source('s1', 'one'), source('s2', 'two')]);
    await svc.searchWithRefusals('what is due', refilled);
    expect(one.embedQuery).toHaveBeenCalledTimes(1);
    expect(two.embedQuery).toHaveBeenCalledTimes(1);
    expect(one.seen[0]!.queryVector).not.toBe(two.seen[0]!.queryVector);
    expect(one.answered).toEqual([[1, 0], [1, 0]]);
    expect(two.answered).toEqual([[0, 1], [0, 1]]);
  });

  it('two searches: each makes its own function and its own embedding call', async () => {
    const store = adapter('vec', { embedQuery: async () => [...VECTOR] });
    const { svc } = setup([store.adapter], [source('s1', 'vec')]);
    await svc.searchWithRefusals('what is due', { executionContext: SYSTEM });
    await svc.searchWithRefusals('what is late', { executionContext: SYSTEM });
    expect(store.embedQuery?.mock.calls).toEqual([['what is due'], ['what is late']]);
    expect(store.seen[1]!.queryVector).not.toBe(store.seen[0]!.queryVector);
  });

  it('a keyword search is handed the function on both rounds, and embeds nothing: the adapter never asks', async () => {
    const store = adapter('vec', { embedQuery: async () => [...VECTOR] });
    const { svc } = setup([store.adapter], [source('s1', 'vec', 'keyword')]);
    await svc.searchWithRefusals('what is due', refilled);
    expect(store.seen).toHaveLength(2);
    expect(store.seen.every((o) => typeof o.queryVector === 'function')).toBe(true);
    expect(store.embedQuery).not.toHaveBeenCalled();
  });

  it('a source its adapter refuses ahead of its embed answers that refusal, with no embedding call, behind an embedder that fails', async () => {
    const store = adapter('vec', {
      refuses: ['stale'],
      embedQuery: async () => {
        throw new Error('embedder down at http://10.0.0.7:11434');
      },
    });
    const { svc } = setup([store.adapter], [source('stale', 'vec')]);
    const refused = await svc.searchWithRefusals('what is due', { executionContext: SYSTEM }).catch((e: unknown) => e);
    expect(refused).toMatchObject({ code: 'KNOWLEDGE_REBUILD_REQUIRED', status: 409 });
    expect(store.embedQuery).not.toHaveBeenCalled();
  });

  it('an adapter without embedQuery is handed nothing and embeds on each call, as before', async () => {
    const store = adapter('plain');
    const { svc } = setup([store.adapter], [source('s1', 'plain')]);
    await svc.searchWithRefusals('what is due', refilled);
    expect(store.seen).toHaveLength(2);
    expect(store.seen.every((o) => !('queryVector' in o))).toBe(true);
    expect(store.embeds()).toBe(2);
  });

  it('an embed that fails uncoded fails the search call that asked, refused as any search throw is', async () => {
    const store = adapter('vec', {
      embedQuery: async () => {
        throw new Error('embedder down at http://10.0.0.7:11434');
      },
    });
    const other = adapter('plain');
    const { svc, logger } = setup([store.adapter, other.adapter], [source('s1', 'vec'), source('s2', 'plain')]);
    const report = await svc.searchWithRefusals('what is due', { executionContext: SYSTEM });
    expect(store.search).toHaveBeenCalledTimes(1);
    expect(report.refused).toEqual([
      {
        sourceId: 's1',
        code: 'SERVICE_UNAVAILABLE',
        status: 503,
        message: "[knowledge] source 's1' could not be searched: its adapter 'vec' failed.",
      },
    ]);
    expect(new Set(report.hits.map((h) => h.sourceId))).toEqual(new Set(['s2']));
    expect(logger.error.mock.calls.some(([line]) => String(line).includes('10.0.0.7'))).toBe(true);
  });

  it("a coded embed failure reaches the adapter as embedQuery threw it, and keeps its code and message", async () => {
    const thrown = Object.assign(new Error('No embedder is registered.'), { code: 'SERVICE_UNAVAILABLE', status: 503 });
    const store = adapter('vec', {
      embedQuery: async () => {
        throw thrown;
      },
    });
    const reached: unknown[] = [];
    store.search.mockImplementationOnce(async (_q, o) => {
      reached.push(await o.queryVector!().catch((e: unknown) => e));
      throw reached[0];
    });
    const other = adapter('plain');
    const { svc } = setup([store.adapter, other.adapter], [source('s1', 'vec'), source('s2', 'plain')]);
    const report = await svc.searchWithRefusals('what is due', { executionContext: SYSTEM });
    expect(reached).toEqual([thrown]);
    expect(reached[0]).toBe(thrown);
    expect(report.refused).toEqual([
      expect.objectContaining({ sourceId: 's1', code: 'SERVICE_UNAVAILABLE', status: 503, message: 'No embedder is registered.' }),
    ]);
  });

  it('a failed embed is shared: one call, and each source of the instance that asked is refused', async () => {
    const store = adapter('vec', {
      embedQuery: async () => {
        throw new Error('embedder down');
      },
    });
    const { svc } = setup([store.adapter], [source('s1', 'vec'), source('s2', 'vec')]);
    const refused = await svc.searchWithRefusals('what is due', { executionContext: SYSTEM }).catch((e: unknown) => e);
    expect(refused).toMatchObject({ code: 'SERVICE_UNAVAILABLE', status: 503 });
    expect(store.search).toHaveBeenCalledTimes(2);
    expect(store.embedQuery).toHaveBeenCalledTimes(1);
  });
});
