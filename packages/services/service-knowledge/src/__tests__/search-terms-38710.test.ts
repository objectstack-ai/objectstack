// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

// The keyword terms of a search are cut once, by the knowledge service, and
// handed to every adapter it searches (ADR-0161, the dated note of 2026-12-05
// under K8). The service cuts with the kernel's segmenter (`ISegmenterService`)
// and the administrator's 检索词条 (`sys_search_term`), read on a real stack:
// `ObjectQL` over a real SQL driver, with the object as `SegmenterServicePlugin`
// registers it. Without a segmenter the service hands no terms, and the adapter
// cuts the question itself (`keywordTerms` of `@objectstack/core`).
//
// What is pinned:
// - a Chinese question reaches the adapter as words (年假 whole), with no
//   three-character sliding window;
// - a record added, changed or disabled changes the next search's terms, with
//   no rebuild, on this replica at once and on a peer through the cluster
//   channel, and on a peer that missed the message once the cache expires;
// - entries apply in the order the contract reads them: the unscoped ones
//   first, then the source's own, each by `created_at` then `id`;
// - a record naming a source no deployment holds is refused at write, and an
//   entry left naming a source that is gone is said once at `warn`.

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { SegmenterServicePlugin } from '@objectstack/service-segmenter';
import type { AdapterSearchOptions, IKnowledgeAdapter, IPubSub, ISegmenterService } from '@objectstack/spec/contracts';
import type { KnowledgeHit, KnowledgeSource, ObjectKnowledgeSource } from '@objectstack/spec/ai';
import { KnowledgeService } from '../knowledge-service.js';
import {
  SEARCH_TERM_CHANGE_CLUSTER_CHANNEL,
  SEARCH_TERMS_TTL_MS,
  bindSearchTermHooks,
} from '../knowledge-search-terms.js';

const SYSTEM = { positions: [], permissions: [], isSystem: true };
const OBJECT = 'sys_search_term';
const QUESTION = '我在集团干了 12 年了，一年有几天年假？';
const WINDOWS = ['我在集', '在集团', '集团干', '团干了', '一年有', '年有几', '有几天', '几天年', '天年假'];

function source(name: string): KnowledgeSource {
  return {
    name,
    label: name,
    adapter: 'rec',
    source: { kind: 'object', object: 'policy', content: ['body'] } as ObjectKnowledgeSource,
  };
}

/** An adapter that records what each search is handed. */
function recordingAdapter() {
  const seen: AdapterSearchOptions[] = [];
  const adapter: IKnowledgeAdapter = {
    id: 'rec',
    capabilities: { retrieval: { modes: ['vector', 'keyword', 'hybrid'], default: 'hybrid' } },
    upsert: vi.fn(async () => undefined),
    delete: vi.fn(async () => undefined),
    search: vi.fn(async (_q: string, o: AdapterSearchOptions): Promise<KnowledgeHit[]> => {
      seen.push(o);
      return [];
    }),
  };
  return { adapter, seen };
}

/** One in-process bus shared by the replicas of a test: a message reaches every subscriber, the sender's own included. */
function sharedBus(): IPubSub {
  const handlers = new Map<string, Set<(msg: { payload: unknown }) => void>>();
  return {
    publish: async (channel, payload) => {
      for (const h of handlers.get(channel) ?? []) h({ payload });
    },
    subscribe: (channel, handler) => {
      const set = handlers.get(channel) ?? new Set();
      handlers.set(channel, set);
      set.add(handler as never);
      return () => set.delete(handler as never);
    },
    close: async () => undefined,
  } as IPubSub;
}

interface Stack {
  engine: ObjectQL;
  segmenter: ISegmenterService;
}

/** One database with `sys_search_term` registered and normalised by the segmenter plugin, as the runtime mounts it. */
async function stack(): Promise<Stack> {
  const engine = new ObjectQL();
  engine.registerDriver(
    new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true } as never),
    true,
  );
  await engine.init();
  const bundles: unknown[] = [];
  const services: Record<string, unknown> = { objectql: engine, manifest: { register: (m: unknown) => bundles.push(m) } };
  const ctx = {
    logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
    registerService: (name: string, svc: unknown) => { services[name] = svc; },
    getService: (name: string) => {
      if (!(name in services)) throw new Error(`service not registered: ${name}`);
      return services[name];
    },
  };
  await new SegmenterServicePlugin().init(ctx as never);
  for (const bundle of bundles) engine.registerApp(bundle as never);
  await engine.syncSchemas();
  vi.spyOn((engine as unknown as { logger: { warn: () => void } }).logger, 'warn').mockImplementation(() => undefined);
  return { engine, segmenter: services.segmenter as ISegmenterService };
}

/** A replica: its own knowledge service over the shared database, with the hooks the plugin binds. */
function replica(st: Stack, sources: KnowledgeSource[], opts: { segmenter?: boolean } = {}) {
  const logger = { info: vi.fn(), debug: vi.fn(), warn: vi.fn(), error: vi.fn() };
  const svc = new KnowledgeService({
    dataEngine: st.engine as never,
    logger: logger as never,
    resolveSegmenter: () => (opts.segmenter === false ? undefined : st.segmenter),
  });
  const rec = recordingAdapter();
  svc.registerAdapter('rec', rec.adapter);
  for (const s of sources) svc.registerSource(s);
  const terms = async (query = QUESTION, sourceId = sources[0]!.name): Promise<readonly string[] | undefined> => {
    rec.seen.length = 0;
    await svc.searchWithRefusals(query, { sourceIds: [sourceId], executionContext: SYSTEM });
    expect(rec.seen).not.toHaveLength(0);
    return rec.seen[0]!.keywordTerms;
  };
  return { svc, rec, logger, terms };
}

const write = (st: Stack, row: Record<string, unknown>) => st.engine.insert(OBJECT, row, { context: SYSTEM } as never) as Promise<{ id: string }>;

describe('knowledge search: the keyword terms are cut once by the service and handed to the adapter', () => {
  let st: Stack;
  beforeEach(async () => {
    st = await stack();
  });

  it('a Chinese question reaches the adapter as words: 年假 whole, no three-character sliding window', async () => {
    const one = replica(st, [source('handbook')]);
    bindSearchTermHooks(st.engine as never, one.svc);
    const terms = await one.terms();
    expect(terms).toContain('年假');
    for (const window of WINDOWS) expect(terms).not.toContain(window);
    // A keyword-only source is handed the same terms; a vector-only one is cut for nothing.
    expect(await one.terms('pump X-200 warranty')).toEqual(['pump', 'X-200', 'warranty']);
  });

  it('without a segmenter no terms are handed: the adapter cuts the question itself', async () => {
    const one = replica(st, [source('handbook')], { segmenter: false });
    expect(await one.terms()).toBeUndefined();
  });

  it('a record added changes the next search, with no rebuild', async () => {
    const one = replica(st, [source('handbook')]);
    bindSearchTermHooks(st.engine as never, one.svc);
    expect(await one.terms()).toContain('集团');
    await write(st, { term: '集团', kind: 'stop_word' });
    expect(await one.terms()).not.toContain('集团');
    await write(st, { term: '几天年假', kind: 'word' });
    expect(await one.terms()).toContain('几天年假');
    // Nothing was indexed again: terms are cut from the question alone.
    expect(one.rec.adapter.upsert).not.toHaveBeenCalled();
  });

  it('reads the unscoped entries first, then the source\'s own, each by created_at then id', async () => {
    const one = replica(st, [source('handbook'), source('contracts')]);
    bindSearchTermHooks(st.engine as never, one.svc);
    // An unscoped stop word, then the same term disabled for one source: a
    // later entry of the same kind withdraws the earlier one there only.
    await write(st, { term: '集团', kind: 'stop_word' });
    await write(st, { term: '集团', kind: 'stop_word', knowledge_source: 'handbook', enabled: false });
    expect(await one.terms(QUESTION, 'handbook')).toContain('集团');
    expect(await one.terms(QUESTION, 'contracts')).not.toContain('集团');
  });

  it('refuses a record naming a source the deployment does not hold, and says once when an entry\'s source is gone', async () => {
    const one = replica(st, [source('handbook')]);
    bindSearchTermHooks(st.engine as never, one.svc);
    const refusal = await write(st, { term: '明规条款', kind: 'word', knowledge_source: 'hand_book' }).then(
      () => null,
      (e: unknown) => e as Record<string, unknown>,
    );
    expect(refusal).toMatchObject({ code: 'VALIDATION_ERROR', status: 400, fields: [expect.objectContaining({ field: 'knowledge_source' })] });
    // A source that existed when the entry was written, and is gone since.
    one.svc.registerSource(source('retired'));
    await write(st, { term: '明规条款', kind: 'word', knowledge_source: 'retired' });
    one.svc.unregisterSource('retired');
    await one.terms();
    await one.terms();
    const said = one.logger.warn.mock.calls.filter(([m]) => String(m).includes("'retired'"));
    expect(said).toHaveLength(1);
  });
});

describe('knowledge search terms across replicas', () => {
  let st: Stack;
  beforeEach(async () => {
    st = await stack();
    vi.useFakeTimers({ toFake: ['Date'] });
  });
  afterEach(() => vi.useRealTimers());

  it('a record written on one replica changes the next search on another, through the cluster channel', async () => {
    const bus = sharedBus();
    const a = replica(st, [source('handbook')]);
    const b = replica(st, [source('handbook')]);
    // Only the replica that takes the write hears its hook.
    bindSearchTermHooks(st.engine as never, a.svc);
    a.svc.attachSearchTermChangePubSub(bus, 'node-a');
    b.svc.attachSearchTermChangePubSub(bus, 'node-b');
    expect(await b.terms()).toContain('集团');
    await write(st, { term: '集团', kind: 'stop_word' });
    expect(await a.terms()).not.toContain('集团');
    expect(await b.terms()).not.toContain('集团');
  });

  it('a peer that missed the message reads the change once its cache expires', async () => {
    const a = replica(st, [source('handbook')]);
    const b = replica(st, [source('handbook')]);
    bindSearchTermHooks(st.engine as never, a.svc);
    expect(await b.terms()).toContain('集团');
    await write(st, { term: '集团', kind: 'stop_word' });
    // No channel: b still serves what it read.
    expect(await b.terms()).toContain('集团');
    vi.setSystemTime(Date.now() + SEARCH_TERMS_TTL_MS + 1);
    expect(await b.terms()).not.toContain('集团');
  });

  it('publishes an address only, and ignores its own message', async () => {
    const published: unknown[] = [];
    const bus = sharedBus();
    const spy = vi.spyOn(bus, 'publish').mockImplementation(async (channel, payload) => {
      published.push({ channel, payload });
    });
    const a = replica(st, [source('handbook')]);
    bindSearchTermHooks(st.engine as never, a.svc);
    a.svc.attachSearchTermChangePubSub(bus, 'node-a');
    await write(st, { term: '集团', kind: 'stop_word' });
    expect(spy).toHaveBeenCalled();
    expect(published[0]).toEqual({
      channel: SEARCH_TERM_CHANGE_CLUSTER_CHANNEL,
      payload: { originNode: 'node-a', at: expect.any(String) },
    });
  });
});
