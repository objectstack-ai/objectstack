// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

// The client queue's reader–writer discipline (`../reader-writer-queue.ts`):
// pure reads on one libSQL client run beside each other, at most
// MAX_SHARED_PER_CLIENT at a time; a write, a transaction or DDL runs alone,
// after the reads in flight and before the reads that arrived after it. The
// adapter cases run a real libSQL store behind a client whose every request
// waits until the test releases it, so what overlaps is read off the order of
// requests, never off a clock; nothing sleeps.

import { afterAll, describe, expect, it } from 'vitest';
import type { Client, InStatement, Transaction } from '@libsql/client';
import type { KnowledgeDocument, KnowledgeSource } from '@objectstack/spec/ai';
import type { AdapterContext } from '@objectstack/spec/contracts';
import { TursoKnowledgeAdapter } from '../index.js';
import { MAX_SHARED_PER_CLIENT, onClientQueue } from '../reader-writer-queue.js';
import { FakeEmbedder, storeOf } from './turso.testkit.js';

const store = storeOf('memory');
afterAll(() => store.closeAll());

const tick = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve!: () => void;
  const promise = new Promise<void>((r) => (resolve = r));
  return { promise, resolve };
}

const source = (name: string): KnowledgeSource =>
  ({ name, label: name, adapter: 'under_test', source: { kind: 'object', object: 'article', content: ['body'] } }) as KnowledgeSource;

const FP_A = { fingerprint: 'fp-test:a', recipeHash: 'rh-test:1' };
const ctx = (s: KnowledgeSource, index = FP_A): AdapterContext => ({ source: s, reason: 'manual', index });

function doc(s: KnowledgeSource, n: string, content: string): KnowledgeDocument {
  const id = `${s.name}:${n}`;
  return { id, sourceId: s.name, sourceRecordId: n, content, metadata: {}, chunks: [{ id: `${id}#0`, documentId: id, index: 0, content }] };
}

describe('reader-writer queue: the discipline itself', () => {
  it('shared sections on one key run side by side, never more than the bound at once', async () => {
    const key = {};
    let running = 0;
    let most = 0;
    const gates = Array.from({ length: MAX_SHARED_PER_CLIENT * 2 + 1 }, () => deferred());
    const done = gates.map((gate) =>
      onClientQueue(key, 'shared', async () => {
        running += 1;
        most = Math.max(most, running);
        await gate.promise;
        running -= 1;
      }),
    );
    await tick();
    expect(running).toBe(MAX_SHARED_PER_CLIENT);
    for (const gate of gates) {
      gate.resolve();
      await tick();
    }
    await Promise.all(done);
    expect(MAX_SHARED_PER_CLIENT).toBeGreaterThan(1);
    expect(most).toBe(MAX_SHARED_PER_CLIENT);
  });

  it('an exclusive section starts after the shared ones in flight end, and before shared ones that arrived after it', async () => {
    const key = {};
    const events: string[] = [];
    const section = (name: string, gate: Promise<void>) => async () => {
      events.push(`${name}:start`);
      await gate;
      events.push(`${name}:end`);
    };
    const r1 = deferred();
    const r2 = deferred();
    const w = deferred();
    const r3 = deferred();
    const done = [
      onClientQueue(key, 'shared', section('r1', r1.promise)),
      onClientQueue(key, 'shared', section('r2', r2.promise)),
      onClientQueue(key, 'exclusive', section('w', w.promise)),
      onClientQueue(key, 'shared', section('r3', r3.promise)),
    ];
    await tick();
    expect(events).toEqual(['r1:start', 'r2:start']);
    r1.resolve();
    await tick();
    expect(events).toEqual(['r1:start', 'r2:start', 'r1:end']);
    r2.resolve();
    await tick();
    expect(events).toEqual(['r1:start', 'r2:start', 'r1:end', 'r2:end', 'w:start']);
    w.resolve();
    await tick();
    r3.resolve();
    await Promise.all(done);
    expect(events).toEqual(['r1:start', 'r2:start', 'r1:end', 'r2:end', 'w:start', 'w:end', 'r3:start', 'r3:end']);
  });

  it('a section that throws frees its place: the next one runs, and the caller gets the error', async () => {
    const key = {};
    const failed = onClientQueue(key, 'exclusive', async () => {
      throw new Error('refused');
    });
    const next = onClientQueue(key, 'exclusive', async () => 'ran');
    await expect(failed).rejects.toThrow('refused');
    await expect(next).resolves.toBe('ran');
  });
});

interface Event {
  label: string;
  kind: 'start' | 'end' | 'tx-begin' | 'tx-end';
  /** For a start: the labels of the other requests in flight at that moment. */
  others?: string[];
}

/**
 * A real libSQL client whose `execute`, `batch` and a transaction's
 * `execute`/`batch` each wait, while `gated`, until the test releases them;
 * every request is labelled with the source name its SQL or arguments carry.
 */
function slowClient(real: Client, names: readonly string[]) {
  const events: Event[] = [];
  const pending: Array<() => void> = [];
  const inFlight: string[] = [];
  const state = { gated: false, most: 0 };
  const labelOf = (statement: unknown): string => {
    const text = JSON.stringify(statement);
    return names.find((n) => text.includes(n)) ?? '-';
  };
  const slow =
    (fn: (...a: unknown[]) => Promise<unknown>) =>
    async (...args: unknown[]): Promise<unknown> => {
      const label = labelOf(args[0]);
      events.push({ label, kind: 'start', others: [...inFlight] });
      inFlight.push(label);
      state.most = Math.max(state.most, inFlight.length);
      try {
        if (state.gated) await new Promise<void>((resolve) => pending.push(resolve));
        return await fn(...args);
      } finally {
        inFlight.splice(inFlight.indexOf(label), 1);
        events.push({ label, kind: 'end' });
      }
    };
  const wrapTx = (tx: Transaction): Transaction =>
    new Proxy(tx, {
      get(t, key) {
        const value = Reflect.get(t, key, t) as unknown;
        if (typeof value !== 'function') return value;
        const fn = (value as (...a: unknown[]) => Promise<unknown>).bind(t);
        if (key === 'execute' || key === 'batch') return slow(fn);
        if (key === 'commit' || key === 'rollback') {
          return async () => {
            events.push({ label: 'tx', kind: 'tx-end' });
            return fn();
          };
        }
        return fn;
      },
    });
  const client = new Proxy(real, {
    get(target, key) {
      const value = Reflect.get(target, key, target) as unknown;
      if (typeof value !== 'function') return value;
      const fn = (value as (...a: unknown[]) => Promise<unknown>).bind(target);
      if (key === 'execute' || key === 'batch') return slow(fn);
      if (key === 'transaction') {
        return async (...args: unknown[]) => {
          events.push({ label: 'tx', kind: 'tx-begin', others: [...inFlight] });
          return wrapTx((await fn(...args)) as Transaction);
        };
      }
      return fn;
    },
  }) as Client;
  /** Releases every waiting request, tick after tick, until `work` has settled. */
  const drain = async (work: Promise<unknown>[]): Promise<void> => {
    let settled = false;
    const all = Promise.allSettled(work).then(() => {
      settled = true;
    });
    while (!settled) {
      await tick();
      for (const release of pending.splice(0)) release();
    }
    await all;
  };
  return { client, events, pending, state, drain };
}

const startsOf = (events: Event[], label: string): number[] =>
  events.flatMap((e, i) => (e.label === label && e.kind === 'start' ? [i] : []));
const endsOf = (events: Event[], label: string): number[] =>
  events.flatMap((e, i) => (e.label === label && e.kind === 'end' ? [i] : []));

describe('reader-writer queue, through the adapter on one client', () => {
  it('N searches on one client overlap: more than one request in flight, never more than the bound', async () => {
    const names = Array.from({ length: 8 }, (_, i) => `src_par${i}`);
    const slow = slowClient(store.client(), names);
    const adapter = new TursoKnowledgeAdapter({ id: 'under_test', client: slow.client, embedder: new FakeEmbedder() });
    for (const name of names) await adapter.upsert([doc(source(name), '1', `spruce cabin ${name}`)], ctx(source(name)));

    slow.state.most = 0;
    slow.events.length = 0;
    slow.state.gated = true;
    const searches = names.map((name) => adapter.search('spruce cabin', { source: source(name), topK: 3 }));
    await slow.drain(searches);

    expect(slow.state.most).toBeGreaterThan(1);
    expect(slow.state.most).toBeLessThanOrEqual(MAX_SHARED_PER_CLIENT);
    // Each search still answers its own source.
    for (const [i, hits] of (await Promise.all(searches)).entries()) {
      expect(hits.map((h) => h.documentId)).toEqual([`${names[i]}:1`]);
    }
  });

  it('a write issued while searches are in flight starts after them, and before a search that arrived after it', async () => {
    const [a, b, w, c] = ['src_alpha', 'src_bravo', 'src_wharf', 'src_delta'].map(source);
    const slow = slowClient(store.client(), [a.name, b.name, w.name, c.name]);
    const adapter = new TursoKnowledgeAdapter({ id: 'under_test', client: slow.client, embedder: new FakeEmbedder() });
    for (const s of [a, b, w, c]) await adapter.upsert([doc(s, '1', `granite quarry ${s.name}`)], ctx(s));

    slow.events.length = 0;
    slow.state.gated = true;
    const first = [adapter.search('granite', { source: a, topK: 3 }), adapter.search('granite', { source: b, topK: 3 })];
    await tick();
    // Both searches are in their first shared section at once.
    expect(slow.pending).toHaveLength(2);
    const write = adapter.delete([`${w.name}:1`], ctx(w));
    await tick();
    const late = adapter.search('granite', { source: c, topK: 3 });
    await tick();
    // Neither the write nor the later search has started a request.
    expect(slow.pending).toHaveLength(2);
    await slow.drain([...first, write, late]);

    const ev = slow.events;
    const wStarts = startsOf(ev, w.name);
    const wEnds = endsOf(ev, w.name);
    expect(wStarts.length).toBeGreaterThan(0);
    // The write began after the searches' requests in flight when it was issued ended.
    expect(endsOf(ev, a.name)[0]).toBeLessThan(wStarts[0]);
    expect(endsOf(ev, b.name)[0]).toBeLessThan(wStarts[0]);
    // Nothing else ran while the write did: no other request started inside its span, none was in flight at its starts.
    const span = ev.slice(wStarts[0], wEnds[wEnds.length - 1] + 1);
    expect(span.filter((e) => e.kind === 'start' && e.label !== w.name)).toEqual([]);
    for (const i of wStarts) expect(ev[i].others).toEqual([]);
    // The search that arrived after the write started after it ended.
    expect(startsOf(ev, c.name)[0]).toBeGreaterThan(wEnds[wEnds.length - 1]);
    expect((await late).map((h) => h.documentId)).toEqual([`${c.name}:1`]);
    slow.state.gated = false;
    expect(await adapter.search('granite', { source: w, topK: 3 })).toEqual([]);
  });

  it("a search that needs a table's keyword index runs its DDL exclusively, with no other search's request inside", async () => {
    const real = store.client();
    const k = source('src_kwold');
    const vs = ['src_vec_one', 'src_vec_two', 'src_vec_three'].map(source);
    const before = new TursoKnowledgeAdapter({ id: 'under_test', client: real, embedder: new FakeEmbedder() });
    await before.upsert([doc(k, '1', 'pump model X-200 manual'), doc(k, '2', 'valve seat')], ctx(k));
    for (const s of vs) await before.upsert([doc(s, '1', `pump housing ${s.name}`)], ctx(s));
    // The table as a release without a keyword index left it.
    const table = `knowledge_${k.name}_g1`;
    for (const name of ['kw-insert', 'kw-delete', 'kw-update']) await real.execute(`DROP TRIGGER "${table}-${name}"`);
    await real.execute(`DROP TABLE "${table}-fts"`);
    await real.execute(`DROP TABLE "${table}-kw"`);

    // A new process: its first keyword search of that table makes the index.
    const slow = slowClient(real, [k.name, ...vs.map((s) => s.name)]);
    const after = new TursoKnowledgeAdapter({ id: 'under_test', client: slow.client, embedder: new FakeEmbedder() });
    await after.healthCheck();
    slow.events.length = 0;
    slow.state.gated = true;
    const searches = [
      ...vs.map((s) => after.search('pump', { source: s, topK: 3, retrieval: { mode: 'vector' } })),
      after.search('X-200', { source: k, topK: 3, retrieval: { mode: 'keyword' } }),
      ...vs.map((s) => after.search('pump', { source: s, topK: 3, retrieval: { mode: 'vector' } })),
    ];
    await slow.drain(searches);
    const answers = await Promise.all(searches);

    const ev = slow.events;
    const begin = ev.findIndex((e) => e.kind === 'tx-begin');
    const end = ev.findIndex((e, i) => i > begin && e.kind === 'tx-end');
    expect(begin).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(begin);
    // No other request in flight when the transaction opened, none started inside it.
    expect(ev[begin].others).toEqual([]);
    expect(ev.slice(begin, end + 1).filter((e) => e.kind === 'start' && e.label !== k.name)).toEqual([]);
    // The index is made, and the keyword search answers from it.
    expect(answers[vs.length].map((h) => h.documentId)).toEqual([`${k.name}:1`]);
    expect((await real.execute(`SELECT count(*) AS n FROM "${table}-kw"`)).rows[0].n).toBe(2);
  });

  it('a generation switched while a search embeds its query is searched again, and answers from the new generation', async () => {
    const client = store.client();
    const s = source('src_switch');
    const other = source('src_steady');
    const builder = new TursoKnowledgeAdapter({ id: 'under_test', client, embedder: new FakeEmbedder() });
    await builder.upsert([doc(s, '1', 'larch shed old')], ctx(s));
    await builder.upsert([doc(other, '1', 'larch fence')], ctx(other));
    const next = { fingerprint: 'fp-test:b', recipeHash: 'rh-test:2' };
    let switches = 0;
    const switching = new (class extends FakeEmbedder {
      override async embed(texts: string[]): Promise<number[][]> {
        // The first embed of the question: the source's index is rebuilt and switched under the search.
        if (switches === 0 && texts.some((t) => t === 'larch shed')) {
          switches += 1;
          await builder.beginBuild(ctx(s, next));
          await builder.upsert([doc(s, '2', 'larch shed new')], ctx(s, next));
          await builder.completeBuild(ctx(s, next));
        }
        return super.embed(texts);
      }
    })();
    const adapter = new TursoKnowledgeAdapter({ id: 'under_test', client, embedder: switching });
    const [hits, steady] = await Promise.all([
      adapter.search('larch shed', { source: s, topK: 3, retrieval: { mode: 'vector' } }),
      adapter.search('larch', { source: other, topK: 3, retrieval: { mode: 'vector' } }),
    ]);
    expect(switches).toBe(1);
    // Two embeds of the question: the attempt the switch voided, and the one that answered.
    expect(switching.texts.filter((t) => t === 'larch shed')).toHaveLength(2);
    expect(hits.map((h) => h.documentId)).toEqual([`${s.name}:2`]);
    expect(steady.map((h) => h.documentId)).toEqual([`${other.name}:1`]);
  });
});
