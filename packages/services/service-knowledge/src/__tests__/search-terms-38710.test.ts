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
import { SEARCH_TERM_PREVIEW_ACTION, holdsMostPassages, registerTermPreviewAction, termPreviewActionHandler } from '../knowledge-term-preview.js';
import {
  SEARCH_TERM_ADD_STOP_WORD_ACTION,
  registerStopWordAddAction,
  stopWordAddActionHandler,
  termKeyOf,
} from '../knowledge-stop-word-add.js';
import { appAutomationElevationOf, keywordTerms, markAppAutomationElevation } from '@objectstack/core';
import { keyOf } from '@objectstack/service-segmenter';
import { SysSearchTerm } from '@objectstack/platform-objects/system';

const SYSTEM = { positions: [], permissions: [], isSystem: true };
/** The preview's caller: an administrator holds `manage_platform_settings`; a member holds none. */
const ADMIN = { userId: 'u_admin', positions: [], permissions: [], systemPermissions: ['manage_platform_settings'], isSystem: false };
const MEMBER = { userId: 'u_member', positions: [], permissions: [], systemPermissions: [], isSystem: false };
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

describe('the term preview (Setup → Search Terms → Preview Terms): the one cut search makes, its stop words, and the passages each term matches', () => {
  let st: Stack;
  beforeEach(async () => {
    st = await stack();
  });

  /** A replica whose adapter counts, recording what it is handed. */
  function counting(sources: KnowledgeSource[], answer: (terms: readonly string[]) => Promise<{ passages: number; matches: number[] }>) {
    const one = replica(st, sources);
    const asked: Array<{ ctx: unknown; terms: readonly string[] }> = [];
    one.rec.adapter.countKeywordMatches = vi.fn(async (ctx, terms) => {
      asked.push({ ctx, terms });
      return answer(terms);
    });
    bindSearchTermHooks(st.engine as never, one.svc);
    return { ...one, asked };
  }

  it('shows the terms search hands the adapter, the stop words dropped, and each term counted in the source named', async () => {
    const one = counting([source('handbook'), source('contracts')], async (terms) => ({ passages: 120, matches: terms.map((_, i) => i * 10) }));
    await write(st, { term: '集团', kind: 'stop_word', knowledge_source: 'handbook' });
    await write(st, { term: '几天年假', kind: 'word' });

    const preview = await one.svc.previewTerms(QUESTION, { source: 'handbook', executionContext: ADMIN });
    const searched = await one.terms(QUESTION, 'handbook');
    expect(preview.cutBy).toBe('segmenter');
    expect(preview.source).toBe('handbook');
    expect(preview.terms.map((t) => t.term)).toEqual(searched);
    expect(preview.stopWords).toEqual(expect.arrayContaining(['我', '集团']));
    expect(preview.stopWords).not.toContain('几天年假');
    // Counted by the source's own adapter, handed exactly the cut, with the source as the service hands it.
    expect(one.asked).toHaveLength(1);
    expect(one.asked[0]!.terms).toEqual(searched);
    expect(one.asked[0]!.ctx).toMatchObject({ source: { name: 'handbook' }, index: { fingerprint: expect.any(String) } });
    expect(preview.passages).toBe(120);
    expect(preview.terms.map((t) => t.passages)).toEqual(searched!.map((_, i) => i * 10));
    // The declared dialog reads exactly these keys: a renamed key would draw an empty dialog.
    const dialog = (SysSearchTerm.actions ?? []).find((a) => a.name === SEARCH_TERM_PREVIEW_ACTION)?.resultDialog;
    // `note` and the offered stop words are present only when there is something to say (pinned below).
    for (const field of dialog?.fields ?? []) {
      if (field.path !== 'note' && field.path !== 'stopWordCandidates') expect(preview, field.path).toHaveProperty(field.path);
    }
    const columns = dialog?.fields?.find((f) => f.path === 'terms')?.columns ?? [];
    expect(columns).toHaveLength(2);
    for (const column of columns) expect(preview.terms[1], column.path).toHaveProperty(column.path);
  });

  it('with no source named: the unscoped words alone, and nothing counted', async () => {
    const one = counting([source('handbook')], async () => ({ passages: 1, matches: [] }));
    await write(st, { term: '集团', kind: 'stop_word', knowledge_source: 'handbook' });
    const preview = await one.svc.previewTerms(QUESTION, { executionContext: ADMIN });
    expect(preview.source).toBeUndefined();
    expect(preview.terms.map((t) => t.term)).toContain('集团');
    expect(one.asked).toHaveLength(0);
    expect(preview.passages).toBeUndefined();
    for (const term of preview.terms) expect(term.passages).toBeUndefined();
    expect(preview.note).toEqual(expect.any(String));
  });

  it('without a segmenter: the cut each store makes (keywordTerms of core), its stop words not reported', async () => {
    const one = replica(st, [source('handbook')], { segmenter: false });
    const preview = await one.svc.previewTerms(QUESTION, { source: 'handbook', executionContext: ADMIN });
    expect(preview.cutBy).toBe('store');
    expect(preview.terms.map((t) => t.term)).toEqual(keywordTerms(QUESTION));
    expect(preview.stopWords).toBeUndefined();
  });

  it('a count the store refuses leaves the terms uncounted and says why, never 0', async () => {
    const one = counting([source('handbook')], async () => {
      throw Object.assign(new Error('The index of this source must be rebuilt.'), { code: 'KNOWLEDGE_REBUILD_REQUIRED', status: 409 });
    });
    const preview = await one.svc.previewTerms(QUESTION, { source: 'handbook', executionContext: ADMIN });
    expect(preview.terms.length).toBeGreaterThan(0);
    for (const term of preview.terms) expect(term.passages).toBeUndefined();
    expect(preview.passages).toBeUndefined();
    expect(preview.note).toEqual(expect.any(String));
  });

  it('refuses an empty question and a source nothing registers with the ADR-0112 envelope', async () => {
    const one = replica(st, [source('handbook')]);
    const refusal = (p: Promise<unknown>) => p.then(() => null, (e: unknown) => e);
    expect(await refusal(one.svc.previewTerms('  ', { executionContext: ADMIN }))).toMatchObject({ code: 'VALIDATION_ERROR', status: 400 });
    expect(await refusal(one.svc.previewTerms(QUESTION, { source: 'hand_book', executionContext: ADMIN }))).toMatchObject({ code: 'VALIDATION_ERROR', status: 400 });
  });

  it('is the handler of sys_search_term.preview_terms: the dialog params in (beside the door\'s recordId and objectName), the preview out', async () => {
    const one = replica(st, [source('handbook')]);
    const registered: Array<[string, string, (ctx: unknown) => Promise<unknown>, string | undefined]> = [];
    registerTermPreviewAction({ registerAction: (o, n, h, p) => { registered.push([o, n, h as never, p]); } }, one.svc, 'com.objectstack.service.knowledge');
    expect(registered.map(([o, n, , p]) => [o, n, p])).toEqual([[OBJECT, SEARCH_TERM_PREVIEW_ACTION, 'com.objectstack.service.knowledge']]);
    const handler = registered[0]![2];
    const door = { recordId: undefined, objectName: OBJECT };
    // The action door hands every body the caller's context elevated (`buildActionExecutionContext`, runtime).
    const executionContext = { ...ADMIN, isSystem: true };
    expect(await handler({ params: { ...door, question: QUESTION, knowledge_source: 'handbook' }, executionContext }))
      .toEqual(await one.svc.previewTerms(QUESTION, { source: 'handbook', executionContext: ADMIN }));
    expect(await handler({ params: { ...door, question: QUESTION, knowledge_source: '' }, executionContext }))
      .toEqual(await one.svc.previewTerms(QUESTION, { executionContext: ADMIN }));
    const refused = await handler({ params: { ...door }, executionContext }).then(() => null, (e: unknown) => e);
    expect(refused).toMatchObject({ code: 'VALIDATION_ERROR', status: 400 });
  });

  // The passage counts are not filtered by record permissions (`IKnowledgeAdapter.countKeywordMatches`):
  // the service itself answers only an administrator or the system, whatever door reached it.
  it('refuses, at the service, a caller that neither is the system nor holds manage_platform_settings, before the store is asked', async () => {
    const one = counting([source('handbook')], async (terms) => ({ passages: 9, matches: terms.map(() => 1) }));
    const refusal = (p: Promise<unknown>) => p.then(() => null, (e: unknown) => e);
    for (const executionContext of [undefined, MEMBER, { ...MEMBER, systemPermissions: ['setup.access'] }]) {
      const refused = await refusal(one.svc.previewTerms(QUESTION, { source: 'handbook', ...(executionContext ? { executionContext } : {}) }));
      expect(refused, JSON.stringify(executionContext)).toMatchObject({ code: 'PERMISSION_DENIED', status: 403 });
      // Refused before the question or the source is read: the refusal names no registered source.
      expect(await refusal(one.svc.previewTerms(QUESTION, { source: 'hand_book', ...(executionContext ? { executionContext } : {}) })))
        .toMatchObject({ code: 'PERMISSION_DENIED', status: 403 });
    }
    expect(one.asked).toHaveLength(0);
    expect((await one.svc.previewTerms(QUESTION, { source: 'handbook', executionContext: SYSTEM })).passages).toBe(9);
    expect((await one.svc.previewTerms(QUESTION, { source: 'handbook', executionContext: ADMIN })).passages).toBe(9);
  });

  it("the action's handler judges the caller by its own capabilities, never by the door's elevation", async () => {
    const one = counting([source('handbook')], async (terms) => ({ passages: 9, matches: terms.map(() => 1) }));
    const handler = termPreviewActionHandler(one.svc);
    const params = { recordId: undefined, objectName: OBJECT, question: QUESTION, knowledge_source: 'handbook' };
    // A member reaching the handler past the door (another engine caller, a body's `execute`) carries the
    // elevation the door gives every body, `isSystem: true`, and still holds no capability.
    for (const executionContext of [undefined, { ...MEMBER, isSystem: true }]) {
      const refused = await handler({ params, ...(executionContext ? { executionContext } : {}) }).then(() => null, (e: unknown) => e);
      expect(refused, JSON.stringify(executionContext)).toMatchObject({ code: 'PERMISSION_DENIED', status: 403 });
    }
    expect(one.asked).toHaveLength(0);
    expect(await handler({ params, executionContext: { ...ADMIN, isSystem: true } })).toMatchObject({ passages: 9 });
  });
});

describe('stop words offered by the term preview, and Add as Stop Word: one entry, the administrator\'s own write', () => {
  let st: Stack;
  beforeEach(async () => {
    st = await stack();
  });

  /** The passages of the source, and how many hold each term (0 for any other). */
  function counting(passages: number, held: Record<string, number>, sources: KnowledgeSource[] = [source('handbook')]) {
    const one = replica(st, sources);
    const asked: Array<readonly string[]> = [];
    one.rec.adapter.countKeywordMatches = vi.fn(async (_ctx, terms) => {
      asked.push(terms);
      return { passages, matches: terms.map((t: string) => held[t] ?? 0) };
    });
    bindSearchTermHooks(st.engine as never, one.svc);
    return { ...one, asked, add: stopWordAddActionHandler(one.svc, st.engine as never) };
  }
  /** The action door hands every body the caller's context elevated, and marked as an action's (`buildActionExecutionContext`, runtime). */
  const door = (caller: Record<string, unknown>) => markAppAutomationElevation({ ...caller, isSystem: true }, 'action');
  const params = (extra: Record<string, unknown> = {}) => ({
    recordId: undefined, objectName: OBJECT, question: QUESTION, knowledge_source: 'handbook', term: '集团', ...extra,
  });
  const refusal = (p: Promise<unknown>) => p.then(() => null, (e: unknown) => e);
  const rowsOf = (term: string) =>
    st.engine.find(OBJECT, { where: { term }, context: SYSTEM } as never) as Promise<Array<Record<string, unknown>>>;

  it('offers a term held by MORE than half of the passages, strictly: exactly half is not offered, half plus one is', async () => {
    expect(holdsMostPassages(5, 10)).toBe(false);
    expect(holdsMostPassages(6, 10)).toBe(true);
    expect(holdsMostPassages(5, 11)).toBe(false);
    expect(holdsMostPassages(6, 11)).toBe(true);
    expect(holdsMostPassages(0, 0)).toBe(false);

    const half = counting(10, { 集团: 5, 年假: 1 });
    const atHalf = await half.svc.previewTerms(QUESTION, { source: 'handbook', executionContext: ADMIN });
    expect(atHalf.terms.find((t) => t.term === '集团')?.passages).toBe(5);
    expect(atHalf.stopWordCandidates).toBeUndefined();
    expect(atHalf.note).toContain('No term is held by more than half');

    const over = counting(10, { 集团: 6, 年假: 1 });
    const overHalf = await over.svc.previewTerms(QUESTION, { source: 'handbook', executionContext: ADMIN });
    expect(overHalf.stopWordCandidates).toEqual(['集团']);
    // The declared dialog reads the key the answer carries.
    const dialog = (SysSearchTerm.actions ?? []).find((a) => a.name === SEARCH_TERM_PREVIEW_ACTION)?.resultDialog;
    expect(dialog?.fields?.find((f) => f.path === 'stopWordCandidates')).toMatchObject({ format: 'code-list' });
  });

  it('offers none, and says so, when the passages are not counted, no source is named, or no segmenter cuts', async () => {
    // A store with no counting member: "Not counted", and no stop word offered.
    const uncounted = replica(st, [source('handbook')]);
    bindSearchTermHooks(st.engine as never, uncounted.svc);
    const notCounted = await uncounted.svc.previewTerms(QUESTION, { source: 'handbook', executionContext: ADMIN });
    expect(notCounted.passages).toBeUndefined();
    expect(notCounted.stopWordCandidates).toBeUndefined();
    expect(notCounted.note).toContain('Not counted');
    expect(notCounted.note).toContain('No stop word is offered: the passages were not counted.');
    // ... and Add as Stop Word refuses, writing nothing.
    const refused = await refusal(stopWordAddActionHandler(uncounted.svc, st.engine as never)({ params: params(), executionContext: door(ADMIN) }));
    expect(refused).toMatchObject({ code: 'VALIDATION_ERROR', status: 400, fields: [expect.objectContaining({ field: 'term' })] });
    expect(await rowsOf('集团')).toHaveLength(0);

    const one = counting(10, { 集团: 9 });
    expect((await one.svc.previewTerms(QUESTION, { executionContext: ADMIN })).stopWordCandidates).toBeUndefined();
    const noSegmenter = replica(st, [source('handbook')], { segmenter: false });
    noSegmenter.rec.adapter.countKeywordMatches = vi.fn(async (_ctx, terms) => ({ passages: 10, matches: terms.map(() => 9) }));
    const storeCut = await noSegmenter.svc.previewTerms(QUESTION, { source: 'handbook', executionContext: ADMIN });
    expect(storeCut.passages).toBe(10);
    expect(storeCut.stopWordCandidates).toBeUndefined();
    expect(storeCut.note).toContain('No stop word is offered');
  });

  it('writes ONE enabled stop word scoped to the source, as the caller, and answers the question cut again', async () => {
    const one = counting(10, { 集团: 6 });
    const insert = vi.spyOn(st.engine, 'insert');
    const answer = await one.add({ params: params(), executionContext: door(ADMIN) });
    expect(answer.outcome).toBe('added');
    const rows = await rowsOf('集团');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ term: '集团', kind: 'stop_word', purpose: 'knowledge', knowledge_source: 'handbook', term_key: '集团' });
    expect(Boolean(rows[0]!.enabled)).toBe(true);
    // The caller's own context: its identity and capabilities, never the door's elevation or its mark.
    expect(insert).toHaveBeenCalledTimes(1);
    const written = (insert.mock.calls[0]![2] as { context: Record<string, unknown> }).context;
    expect(written).toMatchObject({ userId: 'u_admin', systemPermissions: ['manage_platform_settings'], isSystem: false });
    expect(appAutomationElevationOf(written)).toBeUndefined();
    // Cut again after the write: the term is now dropped as a stop word.
    expect(answer.stopWords).toContain('集团');
    expect(answer.terms.map((t) => t.term)).not.toContain('集团');
    // The declared dialog reads the keys the answer carries.
    const dialog = (SysSearchTerm.actions ?? []).find((a) => a.name === SEARCH_TERM_ADD_STOP_WORD_ACTION)?.resultDialog;
    for (const field of dialog?.fields ?? []) if (field.path !== 'note') expect(answer, field.path).toHaveProperty(field.path);
  });

  it('answers that the entry already exists, for the same term key and source, and writes no second row', async () => {
    const one = counting(10, { 集团: 6 });
    // A disabled stop word of the same term for the source: the term is still cut, and still over the bar,
    // yet not offered, since the add would answer `exists`; the note names it.
    await write(st, { term: '集团', kind: 'stop_word', knowledge_source: 'handbook', enabled: false });
    const withEntry = await one.svc.previewTerms(QUESTION, { source: 'handbook', executionContext: ADMIN });
    expect(withEntry.terms.map((t) => t.term)).toContain('集团');
    expect(withEntry.stopWordCandidates).toBeUndefined();
    expect(withEntry.note).toContain("already has an entry of it: '集团'");
    const exists = await one.add({ params: params(), executionContext: door(ADMIN) });
    expect(exists.outcome).toBe('exists');
    expect(exists.message).toContain('already has an entry');
    expect(await rowsOf('集团')).toHaveLength(1);

    // Added once, the second click answers the same, whatever spelling of the term it names.
    const other = counting(10, { 集团: 6 }, [source('handbook'), source('contracts')]);
    const first = await other.add({ params: params({ knowledge_source: 'contracts' }), executionContext: door(ADMIN) });
    expect(first.outcome).toBe('added');
    const second = await other.add({ params: params({ knowledge_source: 'contracts', term: ' 集团 ' }), executionContext: door(ADMIN) });
    expect(second.outcome).toBe('exists');
    const scoped = (await rowsOf('集团')).map((r) => r.knowledge_source).sort();
    expect(scoped).toEqual(['contracts', 'handbook']);
  });

  it('leaves out of the offer a term the source has a custom word of, and not one scoped to another source', async () => {
    const one = counting(10, { 集团: 6 }, [source('handbook'), source('contracts')]);
    await write(st, { term: '集团', kind: 'word', knowledge_source: 'handbook' });
    const handbook = await one.svc.previewTerms(QUESTION, { source: 'handbook', executionContext: ADMIN });
    expect(handbook.stopWordCandidates).toBeUndefined();
    expect(handbook.note).toContain("'handbook' already has an entry of it: '集团'");
    const contracts = await one.svc.previewTerms(QUESTION, { source: 'contracts', executionContext: ADMIN });
    expect(contracts.stopWordCandidates).toEqual(['集团']);
  });

  it("the add's answer carries no note pointing at an offer list its dialog does not show", async () => {
    const one = counting(10, {});
    const probe = await one.svc.previewTerms(QUESTION, { source: 'handbook', executionContext: ADMIN });
    const terms = probe.terms.map((t) => t.term);
    expect(terms.length).toBeGreaterThan(1);
    // Every term over the bar: the preview offers them all and its note points at the list ...
    const all = counting(10, Object.fromEntries(terms.map((t) => [t, 9])));
    const preview = await all.svc.previewTerms(QUESTION, { source: 'handbook', executionContext: ADMIN });
    expect(preview.stopWordCandidates).toEqual(terms);
    expect(preview.note).toContain('Add one with Add as Stop Word');
    // ... the add's dialog shows none, so its answer leaves that sentence out, added or existing.
    const added = await all.add({ params: params({ term: terms[0] }), executionContext: door(ADMIN) });
    expect(added.outcome).toBe('added');
    expect(added.stopWordCandidates?.length).toBeGreaterThan(0);
    expect(added.note ?? '').not.toContain('Offered as stop words');
    const again = await all.add({ params: params({ term: terms[0] }), executionContext: door(ADMIN) });
    expect(again.outcome).toBe('exists');
    expect(again.note ?? '').not.toContain('Offered as stop words');
  });

  it('refuses a caller without manage_platform_settings, whatever door elevation it carries, before anything is read or written', async () => {
    const one = counting(10, { 集团: 6 });
    for (const executionContext of [undefined, door(MEMBER), door({ ...MEMBER, systemPermissions: ['setup.access'] })]) {
      const refused = await refusal(one.add({ params: params(), ...(executionContext ? { executionContext } : {}) }));
      expect(refused, JSON.stringify(executionContext)).toMatchObject({ code: 'PERMISSION_DENIED', status: 403 });
    }
    expect(one.asked).toHaveLength(0);
    expect(await rowsOf('集团')).toHaveLength(0);
  });

  it('refuses a term the preview does not offer, and a missing source or term, with the ADR-0112 envelope', async () => {
    const one = counting(10, { 集团: 5 });
    const atHalf = await refusal(one.add({ params: params(), executionContext: door(ADMIN) }));
    expect(atHalf).toMatchObject({ code: 'VALIDATION_ERROR', status: 400, fields: [expect.objectContaining({ field: 'term' })] });
    expect((atHalf as Error).message).toContain('held by 5 of the 10 passages');
    const notATerm = await refusal(one.add({ params: params({ term: '合同' }), executionContext: door(ADMIN) }));
    expect(notATerm).toMatchObject({ code: 'VALIDATION_ERROR', status: 400 });
    expect((notATerm as Error).message).toContain('is not a term this question is cut into');
    // A word the cut already drops as a stop word is said to be one, not "not a term of the question".
    const dropped = await refusal(one.add({ params: params({ term: '我' }), executionContext: door(ADMIN) }));
    expect(dropped).toMatchObject({ code: 'VALIDATION_ERROR', status: 400, fields: [expect.objectContaining({ field: 'term' })] });
    expect((dropped as Error).message).toContain("'我' is already a stop word when this question is cut for 'handbook'");
    const noSource = await refusal(one.add({ params: params({ knowledge_source: '' }), executionContext: door(ADMIN) }));
    expect(noSource).toMatchObject({ code: 'VALIDATION_ERROR', status: 400, fields: [expect.objectContaining({ field: 'knowledge_source' })] });
    const noTerm = await refusal(one.add({ params: params({ term: ' ' }), executionContext: door(ADMIN) }));
    expect(noTerm).toMatchObject({ code: 'VALIDATION_ERROR', status: 400, fields: [expect.objectContaining({ field: 'term' })] });
    expect(await rowsOf('集团')).toHaveLength(0);
  });

  it('compares a term by the key sys_search_term stores, and is registered beside the preview by the knowledge plugin', () => {
    for (const term of ['集团', 'ＯＡ审批', '  Straße ', 'ΣΊΣΥΦΟΣ', 'ｗｏｒｋ ｏｒｄｅｒ']) expect(termKeyOf(term), term).toBe(keyOf(term));
    const registered: Array<[string, string, string | undefined]> = [];
    const one = replica(st, [source('handbook')]);
    registerStopWordAddAction({ registerAction: (o, n, _h, p) => { registered.push([o, n, p]); } }, one.svc, st.engine as never, 'com.objectstack.service.knowledge');
    expect(registered).toEqual([[OBJECT, SEARCH_TERM_ADD_STOP_WORD_ACTION, 'com.objectstack.service.knowledge']]);
  });
});
