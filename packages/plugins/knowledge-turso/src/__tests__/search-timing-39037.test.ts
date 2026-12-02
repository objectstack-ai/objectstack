// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

// The store's half of the knowledge service's per-search timing line
// (`../search-timing.ts`): through the real `KnowledgeService` over a real
// libSQL store, the line carries the store's database requests (count and
// summed time) and its queue wait — from the moment a search's work is put on
// the client's queue to the moment it starts, summed over its entries — so the
// channel name the store publishes on is the one the service reads. Time is
// read off a fake clock that only the test advances; nothing sleeps.

import { channel } from 'node:diagnostics_channel';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Client, InStatement } from '@libsql/client';
import type { KnowledgeSource } from '@objectstack/spec/ai';
import type { IDataEngine } from '@objectstack/spec/contracts';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import { KnowledgeService } from '@objectstack/service-knowledge';
import { TursoKnowledgeAdapter } from '../index.js';
import { SEARCH_TIMING_CHANNEL, timedQueueEntry, timedSearch } from '../search-timing.js';
import { FakeEmbedder, storeOf } from './turso.testkit.js';

const TIMING_MESSAGE = '[knowledge] search timing';
const TIMING_FIELD = 'knowledgeSearchTiming';
const SYSTEM = { positions: [], permissions: [], isSystem: true } as unknown as ExecutionContext;
/** What every database request of the store costs on the fake clock. */
const REQUEST_MS = 7;

let clock = 0;
beforeEach(() => {
  clock = 1_000;
  vi.spyOn(performance, 'now').mockImplementation(() => clock);
});
afterEach(() => vi.restoreAllMocks());

const store = storeOf('memory');
afterAll(() => store.closeAll());

interface Line {
  statements: number | null;
  ms: { total: number; queue_wait: number | null; statements: number | null };
}

/**
 * A real `:memory:` client whose `execute` and `batch` each advance the fake
 * clock by {@link REQUEST_MS}, after waiting on `gate` while one is set; it
 * counts the requests it was asked.
 */
function gatedClient() {
  const real = store.client();
  const state = { requests: 0, gate: undefined as Promise<void> | undefined };
  const client = new Proxy(real, {
    get(target, key) {
      const value = Reflect.get(target, key, target) as unknown;
      if (key !== 'execute' && key !== 'batch') return typeof value === 'function' ? value.bind(target) : value;
      return async (statement: InStatement | InStatement[], ...rest: unknown[]) => {
        state.requests += 1;
        if (state.gate) await state.gate;
        clock += REQUEST_MS;
        return (value as (...a: unknown[]) => unknown).call(target, statement, ...rest);
      };
    },
  }) as Client;
  return { client, state };
}

/** A data engine double for the service's walk and reads: each `where` key a value, `{ $in }` or `{ $gt }`, then the caller's `limit`. */
function engine(rows: Array<Record<string, unknown>>): IDataEngine {
  const holds = (row: Record<string, unknown>, where: Record<string, unknown>): boolean =>
    Object.entries(where).every(([key, value]) => {
      if (key.startsWith('$')) throw new Error(`this double does not implement the combinator ${key}`);
      const op = value !== null && typeof value === 'object' ? (value as { $in?: unknown[]; $gt?: unknown }) : undefined;
      if (op === undefined) return row[key] === value;
      if (op.$in !== undefined) return op.$in.map(String).includes(String(row[key]));
      if (op.$gt !== undefined) return String(row[key]) > String(op.$gt);
      return false;
    });
  return {
    find: async (_object: string, query: { where?: Record<string, unknown>; limit?: number }) => {
      const matched = rows.filter((r) => holds(r, query?.where ?? {}));
      const page = typeof query?.limit === 'number' ? matched.slice(0, query.limit) : matched;
      return page.map((r) => ({ ...r }));
    },
    count: async () => rows.length,
  } as unknown as IDataEngine;
}

const source = (name: string): KnowledgeSource =>
  ({
    name,
    label: name,
    adapter: 'turso',
    source: { kind: 'object', object: 'article', content: ['body'] },
  }) as KnowledgeSource;

async function built(names: string[]) {
  const { client, state } = gatedClient();
  const adapter = new TursoKnowledgeAdapter({ id: 'turso', client, embedder: new FakeEmbedder() });
  const logger = { info: vi.fn(), debug: vi.fn(), warn: vi.fn(), error: vi.fn() };
  const rows = [
    { id: 'r1', body: 'glacier valley ice field' },
    { id: 'r2', body: 'harbour crane night shift' },
  ];
  const svc = new KnowledgeService({ dataEngine: engine(rows), logger: logger as never });
  svc.registerAdapter('turso', adapter);
  for (const name of names) {
    svc.registerSource(source(name));
    expect(await svc.reindexSource(name)).toMatchObject({ ok: true, indexed: 2 });
  }
  // One untimed search per source first: the store's one-time readiness and keyword-index work are behind it.
  for (const name of names) await svc.searchWithRefusals('glacier', { sourceIds: [name], executionContext: SYSTEM });
  logger.debug.mockClear();
  return { svc, logger, state };
}

const lines = (fn: ReturnType<typeof vi.fn>): Line[] =>
  fn.mock.calls.filter((c) => c[0] === TIMING_MESSAGE).map((c) => (c[1] as Record<string, Line>)[TIMING_FIELD]!);

describe('turso search timing: nothing is measured while nobody subscribes', () => {
  it('a search outside any subscription wraps no queue entry', async () => {
    // First in this file, before any service search subscribed to the channel.
    expect(channel(SEARCH_TIMING_CHANNEL).hasSubscribers).toBe(false);
    const work = async () => undefined;
    await timedSearch(async () => {
      expect(timedQueueEntry(work)).toBe(work);
    });
  });
});

describe('turso search timing, through the real knowledge service', () => {
  it("the line carries the store's request count and summed request time; an uncontended search waits 0 in the queue", async () => {
    const { svc, logger, state } = await built(['solo']);
    const before = state.requests;
    await svc.searchWithRefusals('glacier', { executionContext: SYSTEM });
    const [line] = lines(logger.debug);
    const requests = state.requests - before;
    expect(requests).toBeGreaterThan(0);
    expect(line!.statements).toBe(requests);
    expect(line!.ms.statements).toBe(REQUEST_MS * requests);
    expect(line!.ms.queue_wait).toBe(0);
  });

  it("a search queued behind another search's request waits for it: the time from enqueue to start is its queue wait", async () => {
    const { svc, logger, state } = await built(['one', 'two']);
    let open!: () => void;
    const base = state.requests;
    state.gate = new Promise<void>((resolve) => (open = resolve));
    // `first` takes the queue and holds it on its first request; `second` enqueues behind it.
    const first = svc.searchWithRefusals('glacier', { topK: 2, sourceIds: ['one'], executionContext: SYSTEM });
    await vi.waitFor(() => expect(state.requests).toBeGreaterThan(base));
    const second = svc.searchWithRefusals('harbour', { topK: 3, sourceIds: ['two'], executionContext: SYSTEM });
    await new Promise((resolve) => setImmediate(resolve));
    clock += 100;
    state.gate = undefined;
    open();
    await Promise.all([first, second]);

    const byTopK = new Map(lines(logger.debug).map((l) => [(l as unknown as { topK: number }).topK, l]));
    const held = byTopK.get(2)!;
    const queued = byTopK.get(3)!;
    // The held request's 100 is a request of `first`, never queue wait of its own.
    expect(held.ms.statements).toBe(REQUEST_MS * held.statements! + 100);
    expect(held.ms.queue_wait!).toBeLessThan(100);
    // `second` waited those 100 behind it, and its own requests cost what they cost.
    expect(queued.ms.queue_wait!).toBeGreaterThanOrEqual(100);
    expect(queued.ms.statements).toBe(REQUEST_MS * queued.statements!);
    expect(held.ms.total).toBeGreaterThanOrEqual(held.ms.statements!);
  });
});
