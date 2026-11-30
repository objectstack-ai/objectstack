// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

// The question of one search is embedded once: the service asks an adapter
// that has `embedQuery` for the vector at most once per search, and hands it to
// every `search` call of that search as `queryVector`, the refill round
// included. A keyword search embeds nothing; a search that ranks nothing
// embeds nothing; an adapter without `embedQuery` is searched as before, and
// an embed that throws is refused for its source as a `search` throw is.

import { describe, it, expect, vi } from 'vitest';
import { KnowledgeService, SEARCH_FIRST_ROUND_FACTOR } from '../knowledge-service.js';
import { searchRound } from '../knowledge-service-search.js';
import type { KnowledgeSearchRefusal, SearchTarget } from '../knowledge-service-top-level.js';
import type { AdapterSearchOptions, IKnowledgeAdapter } from '@objectstack/spec/contracts';
import type { KnowledgeHit, KnowledgeRetrievalMode, KnowledgeSource, ObjectKnowledgeSource } from '@objectstack/spec/ai';

const SYSTEM = { positions: [], permissions: [], isSystem: true };
const TOP_K = 3;
const VECTOR = [0.6, 0.8];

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
 * An adapter whose every search fills its ask with passages of one record, so
 * a record-level search refills it. `embeds` counts what a search without a
 * handed vector would have embedded (the adapter's own embed on each call).
 */
function adapter(id: string, opts: { embedQuery?: IKnowledgeAdapter['embedQuery'] } = {}) {
  const seen: AdapterSearchOptions[] = [];
  let embeds = 0;
  const search = vi.fn(async (_query: string, o: AdapterSearchOptions) => {
    seen.push(o);
    if (o.queryVector === undefined && o.retrieval?.mode !== 'keyword') embeds += 1;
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
  return { adapter: a, search, embedQuery, seen, embeds: () => embeds };
}

function setup(adapters: IKnowledgeAdapter[], sources: KnowledgeSource[]) {
  const logger = { debug: vi.fn(), warn: vi.fn(), error: vi.fn() };
  const svc = new KnowledgeService({ logger: logger as never });
  for (const a of adapters) svc.registerAdapter(a.id, a);
  for (const s of sources) svc.registerSource(s);
  return { svc, logger };
}

const refilled = { granularity: 'record' as const, topK: TOP_K, executionContext: SYSTEM };

describe('knowledge search: the question is embedded once a search', () => {
  it('a refilled search: embedQuery once, and both rounds handed the same vector', async () => {
    const store = adapter('vec', { embedQuery: async () => [...VECTOR] });
    const { svc } = setup([store.adapter], [source('s1', 'vec')]);
    await svc.searchWithRefusals('what is due', refilled);
    // The refill ran: the second round asked for more than the first.
    expect(store.seen.map((o) => o.topK)).toEqual([TOP_K * SEARCH_FIRST_ROUND_FACTOR, expect.any(Number)]);
    expect(store.seen[1]!.topK).toBeGreaterThan(store.seen[0]!.topK);
    expect(store.embedQuery).toHaveBeenCalledTimes(1);
    expect(store.embedQuery).toHaveBeenCalledWith('what is due');
    expect(store.seen.map((o) => o.queryVector)).toEqual([VECTOR, VECTOR]);
    expect(store.embeds()).toBe(0);
  });

  it('two sources on one adapter, both refilled: embedQuery once for the whole search', async () => {
    const store = adapter('vec', { embedQuery: async () => [...VECTOR] });
    const { svc } = setup([store.adapter], [source('s1', 'vec'), source('s2', 'vec')]);
    await svc.searchWithRefusals('what is due', refilled);
    expect(store.seen).toHaveLength(4);
    expect(store.embedQuery).toHaveBeenCalledTimes(1);
    expect(store.seen.every((o) => o.queryVector === store.seen[0]!.queryVector)).toBe(true);
  });

  it('two adapters: each embeds the question once, its own way', async () => {
    const one = adapter('one', { embedQuery: async () => [1, 0] });
    const two = adapter('two', { embedQuery: async () => [0, 1] });
    const { svc } = setup([one.adapter, two.adapter], [source('s1', 'one'), source('s2', 'two')]);
    await svc.searchWithRefusals('what is due', refilled);
    expect(one.embedQuery).toHaveBeenCalledTimes(1);
    expect(two.embedQuery).toHaveBeenCalledTimes(1);
    expect(one.seen.map((o) => o.queryVector)).toEqual([[1, 0], [1, 0]]);
    expect(two.seen.map((o) => o.queryVector)).toEqual([[0, 1], [0, 1]]);
  });

  it('a keyword search embeds nothing and hands no vector, on either round', async () => {
    const store = adapter('vec', { embedQuery: async () => [...VECTOR] });
    const { svc } = setup([store.adapter], [source('s1', 'vec', 'keyword')]);
    await svc.searchWithRefusals('what is due', refilled);
    expect(store.seen).toHaveLength(2);
    expect(store.embedQuery).not.toHaveBeenCalled();
    expect(store.seen.every((o) => !('queryVector' in o))).toBe(true);
  });

  it('an adapter without embedQuery is searched as before: no vector handed, its own embed on each call', async () => {
    const store = adapter('plain');
    const { svc } = setup([store.adapter], [source('s1', 'plain')]);
    await svc.searchWithRefusals('what is due', refilled);
    expect(store.seen).toHaveLength(2);
    expect(store.seen.every((o) => !('queryVector' in o))).toBe(true);
    expect(store.embeds()).toBe(2);
  });

  it('an embed that throws uncoded refuses its source as a search throw does, and the adapter is not searched', async () => {
    const store = adapter('vec', {
      embedQuery: async () => {
        throw new Error('embedder down at http://10.0.0.7:11434');
      },
    });
    const other = adapter('plain');
    const { svc, logger } = setup([store.adapter, other.adapter], [source('s1', 'vec'), source('s2', 'plain')]);
    const report = await svc.searchWithRefusals('what is due', { executionContext: SYSTEM });
    expect(store.search).not.toHaveBeenCalled();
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

  it('an embed that throws a coded refusal keeps its code and message', async () => {
    const store = adapter('vec', {
      embedQuery: async () => {
        throw Object.assign(new Error('No embedder is registered.'), { code: 'SERVICE_UNAVAILABLE', status: 503 });
      },
    });
    const other = adapter('plain');
    const { svc } = setup([store.adapter, other.adapter], [source('s1', 'vec'), source('s2', 'plain')]);
    const report = await svc.searchWithRefusals('what is due', { executionContext: SYSTEM });
    expect(report.refused).toEqual([
      expect.objectContaining({ sourceId: 's1', code: 'SERVICE_UNAVAILABLE', status: 503, message: 'No embedder is registered.' }),
    ]);
  });

  it('a round that ranks nothing (an empty organization set, a scope with no ids) embeds nothing', async () => {
    const store = adapter('vec', { embedQuery: async () => [...VECTOR] });
    const host = { checkScope: (hits: KnowledgeHit[]) => hits, label: (s: KnowledgeSource) => s.name, options: {} };
    const target = (name: string, extra: Partial<SearchTarget>): SearchTarget => ({
      source: source(name, 'vec'),
      binding: { adapterId: 'vec', adapter: store.adapter, question: {} },
      ...extra,
    });
    const refused: KnowledgeSearchRefusal[] = [];
    await searchRound.call(
      host as never,
      'what is due',
      [target('s1', { organizationIds: [] }), target('s2', { scope: [{ kind: 'record', ids: [] }] })],
      () => TOP_K,
      undefined,
      refused,
    );
    expect(store.embedQuery).not.toHaveBeenCalled();
    expect(store.seen.every((o) => !('queryVector' in o))).toBe(true);
    // The control: the same round with ids to rank embeds once.
    await searchRound.call(host as never, 'what is due', [target('s3', { scope: [{ kind: 'record', ids: ['r0'] }] })], () => TOP_K, undefined, refused);
    expect(store.embedQuery).toHaveBeenCalledTimes(1);
    expect(refused).toEqual([]);
  });
});
