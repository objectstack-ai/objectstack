// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#38692 phase 1a] A source's retrieval mode (`source.retrieval.mode`) as the
 * knowledge service reads it: the effective mode (the declaration, else the
 * adapter's default), handed to the adapter on every search and logged at
 * `debug`, never answered to the caller; and the four refusal points of a
 * declared mode the adapter does not run (save, registration, the boot's
 * reading, every search). Such a source is still indexed.
 */

import { describe, it, expect, vi } from 'vitest';
import { LiteKernel } from '@objectstack/core';
import type { IDataEngine, IKnowledgeAdapter } from '@objectstack/spec/contracts';
import type {
  KnowledgeHit,
  KnowledgeRetrievalMode,
  KnowledgeSource,
  ObjectKnowledgeSource,
} from '@objectstack/spec/ai';
import { KnowledgeService } from '../knowledge-service.js';
import { KnowledgeServicePlugin } from '../knowledge-service-plugin.js';
import { KnowledgeSourceLoader } from '../knowledge-source-loader.js';
import { knowledgeIndexStatusActionHandler } from '../knowledge-build-actions.js';
import {
  RETRIEVAL_UNSUPPORTED_CODE,
  readRetrieval,
  resolveRetrievalMode,
  retrievalRefusalText,
} from '../knowledge-retrieval-mode.js';

const SYSTEM = { isSystem: true, positions: [], permissions: [] } as never;
const ALL_MODES: KnowledgeRetrievalMode[] = ['vector', 'keyword', 'hybrid'];

function adapterOf(
  id: string,
  retrieval?: { modes: KnowledgeRetrievalMode[]; default: KnowledgeRetrievalMode },
): IKnowledgeAdapter & { searchSpy: ReturnType<typeof vi.fn>; upsertSpy: ReturnType<typeof vi.fn> } {
  const searchSpy = vi.fn(async (_q: string, opts: { source: KnowledgeSource }): Promise<KnowledgeHit[]> => [
    { chunkId: `${opts.source.name}#c1`, documentId: `${opts.source.name}:d1`, sourceId: opts.source.name, snippet: 'x', score: 1 },
  ]);
  const upsertSpy = vi.fn(async () => undefined);
  return {
    id,
    upsert: upsertSpy,
    delete: vi.fn(async () => undefined),
    search: searchSpy,
    ...(retrieval === undefined ? {} : { capabilities: { retrieval } }),
    searchSpy,
    upsertSpy,
  } as never;
}

function source(name: string, adapter: string, mode?: KnowledgeRetrievalMode | 'empty'): KnowledgeSource {
  return {
    name,
    label: name,
    adapter,
    source: {
      kind: 'object',
      object: 'task',
      content: ['title', 'notes'],
      ...(mode === undefined ? {} : { retrieval: mode === 'empty' ? {} : { mode } }),
    } as ObjectKnowledgeSource,
  };
}

function logged() {
  const lines: Array<[string, string]> = [];
  return {
    lines,
    logger: {
      debug: (m: string) => lines.push(['debug', m]),
      info: (m: string) => lines.push(['info', m]),
      warn: (m: string) => lines.push(['warn', m]),
      error: (m: string) => lines.push(['error', m]),
    },
  };
}

describe('resolveRetrievalMode — the effective mode and where it came from', () => {
  const hybridStore = adapterOf('turso', { modes: ALL_MODES, default: 'hybrid' });
  const vectorOnly = adapterOf('vec', { modes: ['vector'], default: 'vector' });
  const silent = adapterOf('memory');

  it('the declaration wins; none declared (or `retrieval: {}`) takes the adapter default', () => {
    for (const mode of ALL_MODES) {
      expect(resolveRetrievalMode(source('s', 'turso', mode), hybridStore)).toEqual({ refused: false, mode, from: 'source' });
    }
    expect(resolveRetrievalMode(source('s', 'turso'), hybridStore)).toEqual({ refused: false, mode: 'hybrid', from: 'adapter' });
    expect(resolveRetrievalMode(source('s', 'turso', 'empty'), hybridStore)).toEqual({ refused: false, mode: 'hybrid', from: 'adapter' });
  });

  it('a mode the adapter does not list is refused, never run another way', () => {
    expect(resolveRetrievalMode(source('s', 'vec', 'keyword'), vectorOnly)).toEqual({
      refused: true,
      declared: 'keyword',
      modes: ['vector'],
    });
  });

  it('an adapter that reports no modes is never told one: none declared searches as before, a declared one is refused', () => {
    expect(resolveRetrievalMode(source('s', 'memory'), silent)).toEqual({ refused: false });
    expect(resolveRetrievalMode(source('s', 'memory', 'vector'), silent)).toEqual({ refused: true, declared: 'vector' });
  });

  it('the refusal text names the declared mode, the modes the store runs and the remedies', () => {
    expect(retrievalRefusalText('vec', 'keyword', vectorOnly)).toBe(
      "its `retrieval.mode` is 'keyword', and the store 'vec' runs 'vector' (default 'vector'); a source is never " +
        "searched in a mode other than the one it declares. Write one of 'vector' as `retrieval.mode`, or remove it " +
        "for the store's default, or bind the source to a store that runs 'keyword'.",
    );
    expect(retrievalRefusalText('memory', 'vector', silent)).toContain(
      "the store 'memory' reports no retrieval modes, so a source on it may only leave `retrieval.mode` out",
    );
  });

  it('the operator reading carries the declaration, the effective mode, its origin and the store modes', () => {
    expect(readRetrieval(source('s', 'turso'), hybridStore)).toEqual({
      mode: 'hybrid',
      from: 'adapter',
      modes: ALL_MODES,
      default: 'hybrid',
    });
    expect(readRetrieval(source('s', 'vec', 'keyword'), vectorOnly)).toEqual({
      declared: 'keyword',
      refused: true,
      modes: ['vector'],
      default: 'vector',
    });
    expect(readRetrieval(source('s', 'memory'), silent)).toEqual({});
  });
});

describe('the search hands the adapter its effective mode', () => {
  it('declared, defaulted, and nothing at all for an adapter that reports no modes', async () => {
    const { lines, logger } = logged();
    const svc = new KnowledgeService({ logger });
    const turso = adapterOf('turso', { modes: ALL_MODES, default: 'hybrid' });
    const memory = adapterOf('memory');
    svc.registerAdapter('turso', turso);
    svc.registerAdapter('memory', memory);
    svc.registerSource(source('kw', 'turso', 'keyword'));
    svc.registerSource(source('dflt', 'turso'));
    svc.registerSource(source('plain', 'memory'));

    const report = await svc.searchWithRefusals('q', { executionContext: SYSTEM });
    expect(report.refused).toEqual([]);
    const modeOf = (name: string) =>
      turso.searchSpy.mock.calls.find(([, o]) => (o as { source: KnowledgeSource }).source.name === name)?.[1]?.retrieval;
    expect(modeOf('kw')).toEqual({ mode: 'keyword' });
    expect(modeOf('dflt')).toEqual({ mode: 'hybrid' });
    expect(memory.searchSpy).toHaveBeenCalledOnce();
    expect('retrieval' in (memory.searchSpy.mock.calls[0]![1] as object)).toBe(false);

    // The mode and its origin are the operator's, at debug; the caller's answer carries neither.
    const debug = lines.filter(([level]) => level === 'debug').map(([, m]) => m);
    expect(debug).toContain("[knowledge] source 'kw' searched in 'keyword' mode (declared by the source).");
    expect(debug).toContain("[knowledge] source 'dflt' searched in 'hybrid' mode (the default of adapter 'turso').");
    expect(JSON.stringify(report)).not.toMatch(/keyword|hybrid|retrieval/);
  });
});

describe('a declared mode the adapter does not run — the four refusal points', () => {
  function bootLike() {
    const { lines, logger } = logged();
    const svc = new KnowledgeService({ logger });
    const vec = adapterOf('vec', { modes: ['vector'], default: 'vector' });
    const memory = adapterOf('memory');
    return { svc, vec, memory, lines };
  }

  it('1 · the save is refused 400 VALIDATION_ERROR, listing the modes the store runs', async () => {
    const svc = new KnowledgeService({ dataEngine: {} as IDataEngine });
    svc.registerAdapter('vec', adapterOf('vec', { modes: ['vector'], default: 'vector' }));
    svc.registerAdapter('memory', adapterOf('memory'));
    const ctx = { userId: 'u1', positions: [], permissions: [] } as never;
    const onVec = await svc.admitAuthoredSource(source('s1', 'vec', 'keyword'), ctx);
    expect(onVec).toMatchObject({ admitted: false, code: 'VALIDATION_ERROR', status: 400 });
    expect((onVec as { message: string }).message).toContain("the store 'vec' runs 'vector' (default 'vector')");
    const onMemory = await svc.admitAuthoredSource(source('s2', 'memory', 'hybrid'), ctx);
    expect(onMemory).toMatchObject({ admitted: false, code: 'VALIDATION_ERROR', status: 400 });
    expect((onMemory as { message: string }).message).toContain("the store 'memory' reports no retrieval modes");
    // A mode the store runs passes this point (the save goes on to its next check).
    const ok = await svc.admitAuthoredSource(source('s3', 'vec', 'vector'), ctx);
    expect((ok as { message?: string }).message ?? '').not.toContain('retrieval.mode');
  });

  it('2 · registration in code refuses it only when its adapter already resolves; the loader takes it', () => {
    const { svc, vec } = bootLike();
    svc.registerAdapter('vec', vec);
    let refused: unknown;
    try {
      svc.registerSource(source('s1', 'vec', 'keyword'));
    } catch (err) {
      refused = err;
    }
    expect(refused).toMatchObject({ code: 'VALIDATION_ERROR', status: 400 });
    expect(String((refused as Error).message)).toContain("registerSource refused source 's1': its `retrieval.mode` is 'keyword'");
    expect(svc.getSource('s1')).toBeUndefined();
    // A published item meets no save and is not refused by the loader: 3 and 4 hold it.
    svc.registerMetadataSource(source('s2', 'vec', 'hybrid'));
    expect(svc.getSource('s2')).toBeDefined();
    // A store not registered yet is no verdict: the source is taken.
    svc.registerSource(source('s3', 'pgvector', 'keyword'));
    expect(svc.getSource('s3')).toBeDefined();
  });

  it('3 · the boot reading names it once at error; 4 · every search lists it in `refused`, never runs it at the default', async () => {
    const { svc, vec, lines } = bootLike();
    svc.registerSource(source('bad', 'vec', 'keyword'));
    svc.registerSource(source('good', 'vec'));
    svc.registerAdapter('vec', vec);

    expect(svc.reportUnsupportedRetrieval()).toEqual(['bad']);
    const errors = lines.filter(([level]) => level === 'error').map(([, m]) => m);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain("[knowledge] source 'bad' is not searched: its `retrieval.mode` is 'keyword'");
    expect(errors[0]).toContain(`answers ${RETRIEVAL_UNSUPPORTED_CODE}`);

    const both = await svc.searchWithRefusals('q', { executionContext: SYSTEM });
    expect(both.hits.map((h) => h.sourceId)).toEqual(['good']);
    expect(both.refused).toEqual([
      expect.objectContaining({ sourceId: 'bad', code: RETRIEVAL_UNSUPPORTED_CODE, status: 503 }),
    ]);
    expect(both.refused[0]!.message).toContain("Knowledge source 'bad' is not searched: its `retrieval.mode` is 'keyword'");
    // Never searched another way.
    expect(vec.searchSpy.mock.calls.map(([, o]) => (o as { source: KnowledgeSource }).source.name)).toEqual(['good']);

    const alone = await svc.search('q', { sourceIds: ['bad'], executionContext: SYSTEM }).catch((e: unknown) => e);
    expect(alone).toMatchObject({ code: RETRIEVAL_UNSUPPORTED_CODE, status: 503 });
  });

  it('a mode declared on an adapter that reports none is refused at every search the same way', async () => {
    const { svc, memory } = bootLike();
    svc.registerSource(source('s1', 'memory', 'vector'));
    svc.registerAdapter('memory', memory);
    expect(svc.reportUnsupportedRetrieval()).toEqual(['s1']);
    const alone = await svc.search('q', { sourceIds: ['s1'], executionContext: SYSTEM }).catch((e: unknown) => e);
    expect(alone).toMatchObject({ code: RETRIEVAL_UNSUPPORTED_CODE, status: 503 });
    expect(memory.searchSpy).not.toHaveBeenCalled();
  });

  it('such a source is still indexed: the mode is read by search alone', async () => {
    const find = vi.fn(async (_o: string, query: { where?: unknown }) =>
      query.where === undefined ? [{ id: 'r1', title: 'T1', notes: 'N1' }] : [],
    );
    const svc = new KnowledgeService({ dataEngine: { find } as unknown as IDataEngine });
    const vec = adapterOf('vec', { modes: ['vector'], default: 'vector' });
    svc.registerSource(source('bad', 'vec', 'keyword'));
    svc.registerAdapter('vec', vec);
    const res = await svc.reindexSource('bad');
    expect(res.ok).toBe(true);
    expect(res.indexed).toBe(1);
    expect(vec.upsertSpy).toHaveBeenCalledOnce();
  });

  it('a published item (the loader, its store already started) is registered and indexed, named at error, refused on every search', async () => {
    const { lines, logger } = logged();
    const find = vi.fn(async (_o: string, query: { where?: unknown }) =>
      query.where === undefined ? [{ id: 'r1', title: 'T1', notes: 'N1' }] : [],
    );
    const svc = new KnowledgeService({ logger, dataEngine: { find } as unknown as IDataEngine });
    const vec = adapterOf('vec', { modes: ['vector'], default: 'vector' });
    // The loader runs at kernel:ready and on metadata:reloaded, after every store's start().
    svc.registerAdapter('vec', vec);
    const loader = new KnowledgeSourceLoader({
      service: svc,
      logger,
      readItems: async () => [source('pkg_bad', 'vec', 'keyword'), source('pkg_good', 'vec')],
      namespaceOf: () => undefined,
      buildOnReload: false,
    });
    const pass = await loader.reconcile('boot');
    expect(pass.added.sort()).toEqual(['pkg_bad', 'pkg_good']);
    expect(svc.getSource('pkg_bad')).toBeDefined();
    expect(lines.filter(([level, m]) => level === 'warn' && m.includes('pkg_bad'))).toEqual([]);

    // Still indexes: the mode is read by search alone.
    expect(await svc.reindexSource('pkg_bad')).toMatchObject({ ok: true, indexed: 1 });
    expect(vec.upsertSpy).toHaveBeenCalledOnce();

    // 3 · the boot reading names it at error.
    expect(svc.reportUnsupportedRetrieval()).toEqual(['pkg_bad']);
    const errors = lines.filter(([level]) => level === 'error').map(([, m]) => m);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain("[knowledge] source 'pkg_bad' is not searched: its `retrieval.mode` is 'keyword'");

    // 4 · every search lists it in `refused` and never runs it.
    const both = await svc.searchWithRefusals('q', { executionContext: SYSTEM });
    expect(both.hits.map((h) => h.sourceId)).toEqual(['pkg_good']);
    expect(both.refused).toEqual([
      expect.objectContaining({ sourceId: 'pkg_bad', code: RETRIEVAL_UNSUPPORTED_CODE, status: 503 }),
    ]);
    expect(vec.searchSpy.mock.calls.map(([, o]) => (o as { source: KnowledgeSource }).source.name)).toEqual(['pkg_good']);
  });

  it('a source on a store not mounted is named by the unmounted reading, not this one', () => {
    const { svc } = bootLike();
    svc.registerSource(source('s1', 'pgvector', 'keyword'));
    expect(svc.reportUnsupportedRetrieval()).toEqual([]);
    expect(svc.describeRetrieval(svc.getSource('s1')!)).toBeUndefined();
  });

  it('the plugin takes the reading at kernel:bootstrapped, beside the unmounted-adapter reading', async () => {
    const reading = vi.spyOn(KnowledgeService.prototype, 'reportUnsupportedRetrieval');
    try {
      const kernel = new LiteKernel({ logger: { level: 'silent' } } as never);
      kernel.use(
        new KnowledgeServicePlugin({
          sources: [source('bad', 'vec', 'keyword'), source('good', 'vec')],
          enableEventSync: false,
          buildAtBoot: false,
        }),
      );
      kernel.use({
        name: 'test.late-store',
        init: async () => undefined,
        start: async (ctx) => {
          ctx.getService<KnowledgeService>('knowledge').registerAdapter('vec', adapterOf('vec', { modes: ['vector'], default: 'vector' }));
        },
      });
      await kernel.bootstrap();
      expect(reading).toHaveBeenCalledTimes(1);
      expect(reading.mock.results[0]?.value).toEqual(['bad']);
      await kernel.shutdown();
    } finally {
      reading.mockRestore();
    }
  });
});

describe('index_status carries each source\'s retrieval and each store\'s modes', () => {
  it('the effective mode and its origin, the refusal, and "reports none" as an absent member', async () => {
    const svc = new KnowledgeService();
    svc.registerSource(source('dflt', 'turso'));
    svc.registerSource(source('bad', 'vec', 'keyword'));
    svc.registerSource(source('plain', 'memory'));
    svc.registerAdapter('turso', adapterOf('turso', { modes: ALL_MODES, default: 'hybrid' }));
    svc.registerAdapter('vec', adapterOf('vec', { modes: ['vector'], default: 'vector' }));
    svc.registerAdapter('memory', adapterOf('memory'));
    const answer = await knowledgeIndexStatusActionHandler(svc)({
      namespace: 'knowledge',
      actionId: 'index_status',
      values: {},
      payload: {},
      ctx: {},
    } as never);
    const details = (answer as {
      details: { sources: Array<{ id: string; retrieval?: unknown }>; adapters: unknown; defaultAdapter?: string };
    }).details;
    // Three stores and none marked the deployment's: a source naming none binds to none.
    expect(details.defaultAdapter).toBeUndefined();
    const byId = Object.fromEntries(details.sources.map((s) => [s.id, s.retrieval]));
    expect(byId.dflt).toEqual({ mode: 'hybrid', from: 'adapter', modes: ALL_MODES, default: 'hybrid' });
    expect(byId.bad).toEqual({ declared: 'keyword', refused: true, modes: ['vector'], default: 'vector' });
    expect(byId.plain).toEqual({});
    expect(details.adapters).toEqual([
      { id: 'turso', retrieval: { modes: ALL_MODES, default: 'hybrid' } },
      { id: 'vec', retrieval: { modes: ['vector'], default: 'vector' } },
      { id: 'memory' },
    ]);
  });

  it('names the store a source that names none binds to: the deployment\'s, else the only one', async () => {
    const marked = new KnowledgeService({ deploymentAdapter: 'turso' });
    marked.registerAdapter('memory', adapterOf('memory'));
    marked.registerAdapter('turso', adapterOf('turso', { modes: ALL_MODES, default: 'hybrid' }));
    const only = new KnowledgeService();
    only.registerAdapter('memory', adapterOf('memory'));
    const ask = { namespace: 'knowledge', actionId: 'index_status', values: {}, payload: {}, ctx: {} } as never;
    const read = async (svc: KnowledgeService) =>
      ((await knowledgeIndexStatusActionHandler(svc)(ask)) as { details: { defaultAdapter?: string } }).details.defaultAdapter;
    expect(await read(marked)).toBe('turso');
    expect(await read(only)).toBe('memory');
  });
});
