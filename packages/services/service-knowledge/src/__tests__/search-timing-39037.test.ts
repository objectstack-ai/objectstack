// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

// One timing line per knowledge search (`knowledge-search-timing.ts`): the
// line a `search_knowledge` call logs carries exactly its declared fields,
// never the question, a record id or a passage; each segment is the sum of
// the calls of its kind, read off a fake clock (no real time is measured);
// a store's numbers reach it over the diagnostics channel and are credited to
// the search that awaited the store, even with two searches in flight; a
// segment that did not run, or a store that reports nothing, reads `null`.

import { channel } from 'node:diagnostics_channel';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetCloudManagedForTesting } from '@objectstack/core';
import type { AdapterSearchOptions, IDataEngine, IKnowledgeAdapter } from '@objectstack/spec/contracts';
import type { KnowledgeHit, KnowledgeRetrievalMode, KnowledgeSource, ObjectKnowledgeSource } from '@objectstack/spec/ai';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import { KnowledgeService } from '../knowledge-service.js';
import {
  ADAPTER_SEARCH_TIMING_CHANNEL,
  SEARCH_TIMING_FIELD,
  SEARCH_TIMING_MESSAGE,
  type SearchTimingLine,
} from '../knowledge-search-timing.js';

const QUESTION = 'QUESTION-ORCHID-7731 what is the leave policy';
const RECORD_IDS = ['rec-SECRET-a1', 'rec-SECRET-b2', 'rec-SECRET-c3'];
const PASSAGE = 'PASSAGE-ZETA-4402 employees accrue leave monthly';
const CALLER = { userId: 'user-1', positions: [], permissions: [], isSystem: false } as unknown as ExecutionContext;
const SYSTEM = { positions: [], permissions: [], isSystem: true } as unknown as ExecutionContext;
const REBUILD = Object.assign(new Error("Knowledge source 's1' needs a rebuild."), {
  code: 'KNOWLEDGE_REBUILD_REQUIRED',
  status: 409,
});

/** The fake clock every `performance.now()` of a test reads; a step of work advances it. */
const clock = { now: 0 };
const advance = (ms: number): void => {
  clock.now += ms;
};

beforeEach(() => {
  clock.now = 1_000;
  vi.spyOn(performance, 'now').mockImplementation(() => clock.now);
});

afterEach(() => {
  vi.restoreAllMocks();
  delete process.env.OS_CLOUD_MANAGED;
  resetCloudManagedForTesting();
});

const storeChannel = channel(ADAPTER_SEARCH_TIMING_CHANNEL);

function source(name: string, adapter: string, mode?: KnowledgeRetrievalMode): KnowledgeSource {
  return {
    name,
    label: name,
    adapter,
    source: {
      kind: 'object',
      object: 'policy',
      content: ['body'],
      ...(mode === undefined ? {} : { retrieval: { mode } }),
    } as ObjectKnowledgeSource,
  };
}

function hit(sourceId: string, record: string): KnowledgeHit {
  return {
    chunkId: `${sourceId}:${record}#0`,
    documentId: `${sourceId}:${record}`,
    sourceId,
    sourceRecordId: record,
    score: 0.9,
    snippet: PASSAGE,
    title: `Title of ${record}`,
  };
}

interface StoreOptions {
  /** What the store publishes per `search` call; absent, it publishes nothing. */
  publishes?: { queueWaitMs: number; statements: number; statementMs: number };
  /** The clock steps its embedding and its own search work take. */
  embedMs?: number;
  searchMs?: number;
  /** Awaited inside `search` before it answers (to hold one search while another runs). */
  hold?: (o: AdapterSearchOptions) => Promise<void>;
  refuses?: boolean;
}

/** A store double: it embeds through `queryVector`, spends clock time, publishes what it measured, answers two records. */
function store(id: string, opts: StoreOptions = {}): IKnowledgeAdapter {
  return {
    id,
    capabilities: { retrieval: { modes: ['vector', 'keyword', 'hybrid'], default: 'hybrid' } },
    upsert: async () => undefined,
    delete: async () => undefined,
    embedQuery: async () => {
      advance(opts.embedMs ?? 0);
      return [0.6, 0.8];
    },
    search: async (_query: string, o: AdapterSearchOptions) => {
      if (opts.refuses) throw REBUILD;
      if (o.retrieval?.mode !== 'keyword') await o.queryVector?.();
      await opts.hold?.(o);
      advance(opts.searchMs ?? 0);
      if (opts.publishes) storeChannel.publish({ ...opts.publishes });
      return [hit(o.source.name, RECORD_IDS[0]!), hit(o.source.name, RECORD_IDS[1]!)];
    },
  };
}

/**
 * A data engine double over the records the caller may read (the first two):
 * it filters by the `where` it is handed (a value, or `{ $in }`), then holds
 * the caller's `limit`. A re-check of hits (`id $in`) takes 3 on the clock,
 * any other read (the caller's readable ids) 2.
 */
function engine(step: (ms: number) => void): IDataEngine {
  const readable: Array<Record<string, unknown>> = RECORD_IDS.slice(0, 2).map((id) => ({ id, body: 'x' }));
  return {
    find: async (_object: string, query: { where?: Record<string, unknown>; limit?: number }) => {
      const where = query?.where ?? {};
      step('id' in where ? 3 : 2);
      const matched = readable.filter((row) =>
        Object.entries(where).every(([key, value]) => {
          if (key.startsWith('$')) throw new Error(`this double does not implement the combinator ${key}`);
          const among = (value as { $in?: unknown[] } | null)?.$in;
          return Array.isArray(among) ? among.includes(row[key]) : row[key] === value;
        }),
      );
      const page = typeof query?.limit === 'number' ? matched.slice(0, query.limit) : matched;
      return page;
    },
  } as unknown as IDataEngine;
}

function setup(adapters: IKnowledgeAdapter[], sources: KnowledgeSource[], withEngine = true) {
  const logger = { info: vi.fn(), debug: vi.fn(), warn: vi.fn(), error: vi.fn() };
  const svc = new KnowledgeService({ logger: logger as never, ...(withEngine ? { dataEngine: engine(advance) } : {}) });
  for (const a of adapters) svc.registerAdapter(a.id, a);
  for (const s of sources) svc.registerSource(s);
  return { svc, logger };
}

/** Every timing line `fn` (a logger method's mock) was handed, as logged. */
function linesOf(fn: ReturnType<typeof vi.fn>): SearchTimingLine[] {
  return fn.mock.calls
    .filter((call) => call[0] === SEARCH_TIMING_MESSAGE)
    .map((call) => (call[1] as Record<string, SearchTimingLine>)[SEARCH_TIMING_FIELD]!);
}

describe('knowledge search timing line', () => {
  it('a search_knowledge call logs one line with exactly the declared fields, and no question, record id or passage', async () => {
    const { svc, logger } = setup(
      [store('turso', { publishes: { queueWaitMs: 4, statements: 3, statementMs: 9 }, embedMs: 5, searchMs: 11 })],
      [source('s1', 'turso')],
    );
    const answer = await svc
      .knowledgeTools()
      .searchKnowledge({ query: QUESTION, topK: 5, scope: [{ object: 'policy', ids: RECORD_IDS }] }, CALLER);
    expect(answer.hits).toHaveLength(2);

    const timingCalls = [...logger.debug.mock.calls, ...logger.info.mock.calls].filter((c) => c[0] === SEARCH_TIMING_MESSAGE);
    expect(timingCalls).toHaveLength(1);
    expect(timingCalls[0]).toHaveLength(2);
    expect(Object.keys(timingCalls[0]![1] as object)).toEqual([SEARCH_TIMING_FIELD]);
    const [line] = linesOf(logger.debug);
    expect(Object.keys(line!).sort()).toEqual(
      ['failed', 'groupBy', 'hits', 'ms', 'refill', 'refused', 'sources', 'statements', 'topK'].sort(),
    );
    expect(Object.keys(line!.ms)).toEqual(['total', 'embed', 'queue_wait', 'statements', 'visible_ids', 'permission_recheck']);
    expect(line).toEqual({
      // The scope the store ranked within: the caller's three ids narrowed to the two they may read — counted.
      sources: [{ id: 's1', mode: 'hybrid', scope: { kind: 'record', terms: 1, ids: 2 } }],
      topK: 5,
      groupBy: false,
      hits: 2,
      refused: 0,
      refill: false,
      failed: false,
      statements: 3,
      // total = visible ids 2 + embed 5 + the store's own 11 + re-check 3; the store's two segments are what it published.
      ms: { total: 21, embed: 5, queue_wait: 4, statements: 9, visible_ids: 2, permission_recheck: 3 },
    });

    const serialized = JSON.stringify(timingCalls[0]);
    for (const content of ['QUESTION-ORCHID-7731', 'leave policy', 'PASSAGE-ZETA-4402', 'accrue', 'Title of', ...RECORD_IDS]) {
      expect(serialized).not.toContain(content);
    }
  });

  it('a store that publishes nothing leaves queue_wait and statements null; a keyword search and a system caller leave embed, visible_ids and permission_recheck null', async () => {
    const { svc, logger } = setup([store('quiet', { searchMs: 7 })], [source('s1', 'quiet', 'keyword')]);
    await svc.searchWithRefusals(QUESTION, { topK: 4, executionContext: SYSTEM });
    const [line] = linesOf(logger.debug);
    expect(line).toMatchObject({
      sources: [{ id: 's1', mode: 'keyword', scope: null }],
      statements: null,
      ms: { total: 7, embed: null, queue_wait: null, statements: null, visible_ids: null, permission_recheck: null },
    });
  });

  it('two sources on one store and a refill round: the store segments are summed over every search call', async () => {
    const publishes = { queueWaitMs: 2, statements: 1, statementMs: 5 };
    const refilling: IKnowledgeAdapter = {
      ...store('turso', { publishes }),
      // Saturates every ask of record r1 alone, so a record-level search refills.
      search: async (_q: string, o: AdapterSearchOptions) => {
        storeChannel.publish({ ...publishes });
        return Array.from({ length: o.topK }, (_, n) => ({ ...hit(o.source.name, 'r1'), chunkId: `${o.source.name}:r1#${n}` }));
      },
    };
    const { svc, logger } = setup([refilling], [source('s1', 'turso'), source('s2', 'turso')], false);
    await svc.searchWithRefusals(QUESTION, { topK: 3, granularity: 'record', executionContext: SYSTEM });
    const [line] = linesOf(logger.debug);
    expect(line!.refill).toBe(true);
    // Two sources, two rounds: four search calls, each publishing once.
    expect(line!.statements).toBe(4);
    expect(line!.ms.queue_wait).toBe(8);
    expect(line!.ms.statements).toBe(20);
  });

  it('two searches in flight at once: each line is credited with its own store calls only', async () => {
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    const slow = store('slow', { publishes: { queueWaitMs: 40, statements: 2, statementMs: 6 }, hold: () => held });
    const fast = store('fast', { publishes: { queueWaitMs: 1, statements: 7, statementMs: 3 } });
    const { svc, logger } = setup([slow, fast], [source('a', 'slow'), source('b', 'fast')], false);
    const first = svc.searchWithRefusals(QUESTION, { topK: 2, sourceIds: ['a'], executionContext: SYSTEM });
    await svc.searchWithRefusals(QUESTION, { topK: 3, sourceIds: ['b'], executionContext: SYSTEM });
    release();
    await first;
    const lines = linesOf(logger.debug);
    expect(lines.map((l) => [l.topK, l.statements, l.ms.queue_wait, l.ms.statements])).toEqual([
      [3, 7, 1, 3],
      [2, 2, 40, 6],
    ]);
  });

  it('a search that throws still logs its line, failed', async () => {
    const { svc, logger } = setup([store('turso', { refuses: true })], [source('s1', 'turso')], false);
    await expect(svc.searchWithRefusals(QUESTION, { topK: 5, executionContext: SYSTEM })).rejects.toMatchObject({
      code: 'KNOWLEDGE_REBUILD_REQUIRED',
    });
    const [line] = linesOf(logger.debug);
    expect(line).toMatchObject({ failed: true, hits: 0, sources: [{ id: 's1' }] });
  });

  it('at info on a cloud-hosted runtime (OS_CLOUD_MANAGED=1), at debug elsewhere', async () => {
    const { svc, logger } = setup([store('turso')], [source('s1', 'turso')], false);
    await svc.searchWithRefusals(QUESTION, { executionContext: SYSTEM });
    expect([linesOf(logger.info).length, linesOf(logger.debug).length]).toEqual([0, 1]);

    process.env.OS_CLOUD_MANAGED = '1';
    resetCloudManagedForTesting();
    await svc.searchWithRefusals(QUESTION, { executionContext: SYSTEM });
    expect([linesOf(logger.info).length, linesOf(logger.debug).length]).toEqual([1, 1]);
  });
});
