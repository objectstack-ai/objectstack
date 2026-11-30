// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * How a scoped search reads its passage table, pinned by the query plan, not
 * by a clock: on a remote database each pass over the table costs its rows'
 * pages over the network, and the statement is bounded (`requestTimeoutMs`).
 * A record scope or a metadata filter is read once a statement, into the set
 * of the passages in scope, and every other read of the passage table is a
 * lookup by its key; the keyword leg's candidates are read once, not once for
 * its counts and once for its ranks. And a request past its bound answers
 * `TIMEOUT` (504), never "the store is not ready".
 */

import { afterAll, describe, expect, it } from 'vitest';
import type { Client, InArgs } from '@libsql/client';
import type { KnowledgeDocument, KnowledgeSource } from '@objectstack/spec/ai';
import type { AdapterContext, AdapterSearchOptions } from '@objectstack/spec/contracts';
import { TursoKnowledgeAdapter } from '../index.js';
import { FakeEmbedder, storeOf } from './turso.testkit.js';

const source = (name: string): KnowledgeSource =>
  ({ name, label: name, adapter: 'under_test', source: { kind: 'object', object: 'clause', content: ['body'] } }) as KnowledgeSource;

const FP = { fingerprint: 'fp-test:scope', recipeHash: 'rh-test:1' };
const ctx = (s: KnowledgeSource): AdapterContext => ({ source: s, reason: 'manual', index: FP });

/** Clause `i` of policy `i % 6`, in unit `i % 3`, in organization `org_a`; the text shares words across clauses. */
function clauses(s: KnowledgeSource, n: number): KnowledgeDocument[] {
  return Array.from({ length: n }, (_, i) => {
    const id = `${s.name}:${String(i).padStart(3, '0')}`;
    const content = `差旅 住宿标准 年假 ${i % 2 === 0 ? '出差 报销' : '涉密 岗位'} clause w${i % 9}x w${(i * 7) % 11}x`;
    return {
      id,
      sourceId: s.name,
      sourceRecordId: `r${i}`,
      organizationId: 'org_a',
      content,
      title: `Policy ${i % 6}`,
      metadata: { policy: `pol_${i % 6}`, units: ['root', `unit_${i % 3}`], status: i % 4 === 0 ? 'draft' : 'published' },
      chunks: [{ id: `${id}#0`, documentId: id, index: 0, content }],
    };
  });
}

/** A client that records every statement it runs, beside the raw client the plans are read on. */
function recording(raw: Client) {
  const statements: Array<{ sql: string; args: InArgs }> = [];
  const client = new Proxy(raw, {
    get(t, key) {
      const value = Reflect.get(t, key, t) as unknown;
      if (typeof value !== 'function') return value;
      const fn = (value as (...a: unknown[]) => unknown).bind(t);
      if (key !== 'execute') return fn;
      return (st: string | { sql: string; args?: InArgs }) => {
        statements.push(typeof st === 'string' ? { sql: st, args: [] } : { sql: st.sql, args: st.args ?? [] });
        return fn(st);
      };
    },
  }) as Client;
  return { client, statements };
}

interface PlanRow {
  id: number;
  parent: number;
  detail: string;
}

/**
 * The reads of `table` (the passage table itself, never its `-kw`, `-fts`,
 * `-vec` or `-org` objects' own rows) a plan makes other than a lookup by its
 * key, each with the plan steps above it.
 */
function passesOver(plan: PlanRow[], table: string): Array<{ detail: string; under: string[] }> {
  const byId = new Map(plan.map((r) => [r.id, r]));
  const own = new RegExp(`^(SCAN|SEARCH) ${table}(?![-_\\w])`);
  const byKey = new RegExp(`USING (COVERING )?INDEX sqlite_autoindex_${table}_1 \\(chunk_id=\\?\\)$`);
  return plan
    .filter((r) => own.test(r.detail) && !byKey.test(r.detail))
    .map((r) => {
      const under: string[] = [];
      for (let p = byId.get(r.parent); p; p = byId.get(p.parent)) under.push(p.detail);
      return { detail: r.detail, under };
    });
}

describe('knowledge-turso: a scoped search reads its passage table once a statement', () => {
  const store = storeOf('file');
  afterAll(() => store.closeAll());

  async function built(name: string, vectorIndexThreshold: number) {
    const raw = store.client();
    const watched = recording(raw);
    const s = source(name);
    const adapter = new TursoKnowledgeAdapter({ id: 'under_test', client: watched.client, embedder: new FakeEmbedder(), vectorIndexThreshold });
    await adapter.beginBuild(ctx(s));
    await adapter.upsert(clauses(s, 48), ctx(s));
    await adapter.completeBuild(ctx(s));
    return { raw, adapter, s, table: `knowledge_${name}_g1`, statements: watched.statements };
  }

  /** The search statements (`WITH …`) one search ran, each with its plan. */
  async function plansOf(at: Awaited<ReturnType<typeof built>>, opts: Partial<AdapterSearchOptions>, query = '我在集团干了几年 年假 住宿标准 w1x') {
    const from = at.statements.length;
    const hits = await at.adapter.search(query, { source: at.s, topK: 4, index: { fingerprint: FP.fingerprint }, ...opts });
    // The search statements, not the estimate of a scope's share (`WITH RECURSIVE`, a sample of rows by rowid).
    const searches = at.statements.slice(from).filter((st) => /^\s*WITH\b/.test(st.sql) && !/^\s*WITH RECURSIVE\b/.test(st.sql));
    expect(searches.length).toBeGreaterThan(0);
    const plans: PlanRow[][] = [];
    for (const st of searches) {
      const plan = await at.raw.execute({ sql: `EXPLAIN QUERY PLAN ${st.sql}`, args: st.args });
      plans.push(plan.rows.map((r) => ({ id: Number(r.id), parent: Number(r.parent), detail: String(r.detail) })));
    }
    return { hits, plans };
  }

  const scopes: Array<[string, Partial<AdapterSearchOptions>]> = [
    ['a metadata (parent) scope term', { organizationIds: ['org_a'], scope: [{ kind: 'metadata', field: 'units', ids: ['unit_1'] }] }],
    ['a record scope term', { scope: [{ kind: 'record', ids: ['r1', 'r4', 'r7'] }] }],
    ['a parent and a record term', { scope: [{ kind: 'metadata', field: 'policy', ids: ['pol_2'] }, { kind: 'record', ids: ['r5'] }] }],
    ['a metadata filter', { filter: { status: 'published' } }],
  ];

  for (const index of [{ name: 'exact', threshold: Infinity }, { name: 'approximate', threshold: 1 }]) {
    for (const [what, opts] of scopes) {
      it(`${what}, ${index.name} vector leg: the scope is read once, into one set; every other read of the table is by key`, async () => {
        const at = await built(`plan_${index.name}_${scopes.findIndex(([w]) => w === what)}`, index.threshold);
        const { hits, plans } = await plansOf(at, opts);
        expect(hits.length).toBeGreaterThan(0);
        for (const plan of plans) {
          const passes = passesOver(plan, at.table);
          // One pass, the one that fills the scope set; the vector leg, the keyword candidates, the
          // keyword counts and the rows answered read the passages in scope by their key.
          expect(passes, JSON.stringify(passes)).toHaveLength(1);
          expect(passes[0].under).toContain('MATERIALIZE scope');
        }
        // The keyword candidates are read once a search, for the counts and the ranks both: by the
        // first statement, and never again by a vector statement after it.
        expect(plans.flat().filter((r) => r.detail === 'MATERIALIZE cand')).toHaveLength(1);
        expect(plans[0].some((r) => r.detail === 'MATERIALIZE cand')).toBe(true);
      });
    }
  }

  it('the scope set holds what the scope held before: the same hits as the terms read row by row', async () => {
    const at = await built('plan_same', Infinity);
    const docs = clauses(at.s, 48);
    const ids = (hits: Array<{ documentId: string }>) => hits.map((h) => h.documentId).sort();
    const inUnit1 = docs.filter((d) => (d.metadata!.units as string[]).includes('unit_1')).map((d) => d.id);
    const hits = await at.adapter.search('年假 clause', { source: at.s, topK: 48, scope: [{ kind: 'metadata', field: 'units', ids: ['unit_1'] }] });
    expect(ids(hits)).toEqual([...inUnit1].sort());
    const both = await at.adapter.search('年假 clause', {
      source: at.s,
      topK: 48,
      scope: [{ kind: 'metadata', field: 'policy', ids: ['pol_2'] }],
      filter: { status: 'published' },
    });
    expect(ids(both)).toEqual(
      docs.filter((d) => d.metadata!.policy === 'pol_2' && d.metadata!.status === 'published').map((d) => d.id).sort(),
    );
  });

  it('a search without a scope or a filter makes no scope set', async () => {
    const at = await built('plan_unscoped', Infinity);
    const { plans } = await plansOf(at, { organizationIds: ['org_a'] });
    for (const plan of plans) expect(plan.some((r) => r.detail === 'MATERIALIZE scope')).toBe(false);
  });
});

describe('knowledge-turso: a request past its bound', () => {
  it('answers TIMEOUT (504), "did not answer in time", never "not ready", for a search statement', async () => {
    const store = storeOf('memory');
    const real = store.client();
    const s = source('timed');
    await new TursoKnowledgeAdapter({ id: 'under_test', client: real, embedder: new FakeEmbedder() }).upsert(clauses(s, 4), ctx(s));
    // The search statement hangs, as a slow statement on a remote database does.
    const hanging = new Proxy(real, {
      get(t, key) {
        const value = Reflect.get(t, key, t) as unknown;
        if (typeof value !== 'function') return value;
        const fn = (value as (...a: unknown[]) => unknown).bind(t);
        if (key !== 'execute') return fn;
        return (st: string | { sql: string }) =>
          /^\s*WITH\b/.test(typeof st === 'string' ? st : st.sql) ? new Promise(() => undefined) : fn(st);
      },
    }) as Client;
    const adapter = new TursoKnowledgeAdapter({ id: 'under_test', client: hanging, embedder: new FakeEmbedder(), requestTimeoutMs: 60 });
    const err = await adapter.search('年假', { source: s, topK: 4, index: { fingerprint: FP.fingerprint } }).then(
      () => undefined,
      (e: unknown) => e as Error & Record<string, unknown>,
    );
    expect(err).toMatchObject({ code: 'TIMEOUT', status: 504, remedy: expect.stringContaining('requestTimeoutMs') });
    expect(err!.message).toBe('The knowledge store (libSQL) did not answer in time: a request to its database took longer than 60 ms.');
    expect(err!.message).not.toMatch(/not ready/);
    store.closeAll();
  });
});
