// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The bench's segment seams over the REAL adapter and the REAL knowledge
 * service (from source), with no database: a fake pool answers the store's
 * statements and a fake engine the service's reads. Pinned: which statement is
 * the ranking one and what its WHERE holds, how many calls of each kind one
 * `search_knowledge` makes, and that a failed embed is counted — statement
 * shape and call counts only, never a duration. When the store's SQL or the
 * service's read shapes change, this file reds before `run.mjs` mislabels a
 * segment.
 */

import { describe, expect, it } from 'vitest';
import { KnowledgeService, createKnowledgeTools } from '@objectstack/service-knowledge';
import { PgvectorKnowledgeAdapter } from '../src/index.ts';
import {
  classifyStatement,
  createSearchRecorder,
  extractRankingWhere,
  rankingShape,
  summarizeRecord,
  timedAdapter,
  timedEmbedder,
  timedEngine,
  timedPool,
} from './instrument.mjs';

const DIMS = 8;
const TOP_K = 5;

const CLAUSE_SCHEMA = {
  name: 'clause',
  fields: {
    title: { type: 'text' },
    body: { type: 'textarea' },
    unit: { type: 'lookup', reference: 'unit' },
  },
};
const UNIT_SCHEMA = { name: 'unit', fields: { name: { type: 'text' } } };
const SOURCE = {
  name: 'clauses',
  label: 'clauses',
  adapter: 'pgvector',
  source: { kind: 'object', object: 'clause', content: ['title', 'body'], metadataFields: ['unit'] },
};
const CALLER = { userId: 'reader', isSystem: false };
const SYSTEM = { userId: 'system', isSystem: true };

/** A store with one active generation whose fingerprint is the one the service searches under, and 30 ranked passages. */
function fakeStore() {
  const sent = [];
  const state = { fingerprint: undefined };
  const answer = async (text, params) => {
    sent.push({ text, params });
    if (text.includes('FROM pg_extension')) return { rows: [{ schema: 'public', version: '0.8.7' }] };
    if (text.includes('to_regclass')) return { rows: [{ present: 'x' }] };
    if (/SELECT generation, fingerprint, recipe_hash, dim, state FROM/.test(text)) {
      return { rows: [{ generation: 1, fingerprint: state.fingerprint ?? null, recipe_hash: null, dim: DIMS, state: 'active' }] };
    }
    if (classifyStatement(text) === 'ranking') {
      return {
        rows: Array.from({ length: 30 }, (_, i) => ({
          chunk_id: `ch_${i}`,
          document_id: `doc_${i}`,
          source_record_id: `rec_${i}`,
          content: `passage ${i}`,
          title: null,
          metadata: { unit: 'u1' },
          doc_hash: null,
          heading_path: null,
          vpos: i + 1,
          kpos: null,
        })),
      };
    }
    return { rows: [] };
  };
  const pool = { query: answer, connect: async () => ({ query: answer, release: () => undefined }) };
  return { pool, sent, state };
}

/** Reads as the service makes them: hits by `id $in`, the caller reads only `rec_0`; the system reads all. */
function fakeEngine() {
  const reads = [];
  return {
    reads,
    engine: {
      getSchema: (name) => (name === 'clause' ? CLAUSE_SCHEMA : name === 'unit' ? UNIT_SCHEMA : undefined),
      async find(object, query, options) {
        reads.push({ object, query, options });
        const ctx = query?.context ?? options?.context;
        const ids = query?.where?.id?.$in ?? [];
        return ids.filter((id) => ctx?.isSystem || id === 'rec_0').map((id) => ({ id }));
      },
    },
  };
}

function setup({ failEmbed = false } = {}) {
  const recorder = createSearchRecorder({ keepStatements: true });
  const store = fakeStore();
  const { engine, reads } = fakeEngine();
  const embedder = {
    id: 'unit',
    dimensions: DIMS,
    model: 'unit-model',
    embed: async (texts) => {
      if (failEmbed) throw new Error('embedder down');
      return texts.map(() => Array.from({ length: DIMS }, (_, i) => (i === 0 ? 1 : 0)));
    },
  };
  const adapter = new PgvectorKnowledgeAdapter({
    id: 'pgvector',
    pool: timedPool(store.pool, recorder),
    embedder: timedEmbedder(embedder, recorder),
  });
  // The store answers under whatever fingerprint the service searches with.
  const fingerprinted = Object.assign(Object.create(adapter), {
    search(query, opts) {
      store.state.fingerprint = opts.index?.fingerprint;
      return adapter.search(query, opts);
    },
  });
  const errors = [];
  const svc = new KnowledgeService({
    dataEngine: timedEngine(engine, recorder),
    logger: { debug: () => undefined, warn: () => undefined, error: (m) => errors.push(m) },
  });
  svc.registerAdapter('pgvector', timedAdapter(fingerprinted, recorder));
  svc.registerSource(SOURCE);
  const tools = createKnowledgeTools(svc);
  const search = async (input, ctx) => recorder.run({}, () => tools.searchKnowledge(input, ctx));
  return { search, store, reads, errors };
}

describe('bench instrument — segment seams over the real adapter and service', () => {
  it('a caller the re-check narrows: two rounds, one embed serving both, one ranking statement and one re-check', async () => {
    const { search } = setup();
    const outcome = await search({ query: 'leave policy', topK: TOP_K }, CALLER);
    expect(outcome.error).toBeUndefined();
    const s = summarizeRecord(outcome);
    expect(s.hits).toBe(1);
    // topK × 5, then the refill's topK × 20 (the service's SEARCH_FIRST_ROUND_FACTOR and SEARCH_REFILL_FACTOR).
    expect(outcome.record.adapterCalls.map((c) => c.asked)).toEqual([TOP_K * 5, TOP_K * 20]);
    expect(s.rounds).toBe(2);
    expect(s.refilled).toBe(true);
    // The question is embedded once for the search; the refill reuses its vector.
    expect(s.calls.embed).toBe(1);
    expect(s.calls.ranking).toBe(2);
    expect(s.calls.permission_recheck).toBe(2);
    // The caller's readable ids, read once before ranking (unscoped search).
    expect(s.calls.visible_ids).toBe(1);
    // Every ranking statement went out on a timed checkout, one-shot or held for a transaction.
    expect(s.calls.pool_wait).toBeGreaterThanOrEqual(s.calls.ranking);
    expect(s.embedFailures).toBe(0);
  });

  it('the system identity: one round, no re-check, no readable-id read', async () => {
    const { search } = setup();
    const s = summarizeRecord(await search({ query: 'leave policy', topK: TOP_K }, SYSTEM));
    expect(s.rounds).toBe(1);
    expect(s.refilled).toBe(false);
    expect(s.calls.ranking).toBe(1);
    expect(s.calls.permission_recheck).toBe(0);
    expect(s.calls.visible_ids).toBe(0);
  });

  it('a parent scope is a metadata conjunct of the ranking statement WHERE, which extractRankingWhere returns with its parameters', async () => {
    const { search } = setup();
    const outcome = await search({ query: 'leave policy', topK: TOP_K, scope: [{ object: 'unit', ids: ['u1', 'u2'] }] }, CALLER);
    expect(outcome.error).toBeUndefined();
    const s = summarizeRecord(outcome);
    // A parent term skips the readable-id narrowing.
    expect(s.calls.visible_ids).toBe(0);
    const [first] = outcome.record.rankings;
    expect(first.shape).toEqual({
      vectorLeg: true,
      keywordLeg: true,
      organizationFilter: false,
      recordScope: false,
      metadataScope: true,
    });
    const parts = extractRankingWhere(first.text, first.params);
    expect(parts).toBeDefined();
    expect(parts.table).toMatch(/"knowledge_vec_d8"$/);
    expect(parts.where).toMatch(/^source_id = \$1 AND generation = \$2 AND EXISTS/);
    expect(parts.where).toContain('jsonb_array_elements(CASE jsonb_typeof(');
    // $1 source, $2 generation, the scope's ids and its field: the leg's LIMIT is the next one.
    expect(parts.params).toEqual([
      'clauses',
      1,
      ['u1', 'u2'],
      'unit',
      ['{"unit":"u1"}', '{"unit":["u1"]}', '{"unit":"u2"}', '{"unit":["u2"]}'],
    ]);
    expect(parts.where).toContain('metadata @> ANY($5::jsonb[])');
    const highest = Math.max(...[...parts.where.matchAll(/\$(\d+)/g)].map((m) => Number(m[1])));
    expect(highest).toBe(parts.params.length);
  });

  it('a record scope is a record conjunct; a statement with no vector leg is not taken apart', () => {
    expect(rankingShape("WITH vec AS (SELECT 1 AS distance FROM t WHERE source_record_id = ANY($3::text[]))").recordScope).toBe(true);
    expect(extractRankingWhere('WITH cand AS (SELECT chunk_id, 0 AS distance FROM t WHERE x)', ['a', 1, 5])).toBeUndefined();
  });

  it('a failed embed is counted, and the search is refused SERVICE_UNAVAILABLE naming the source, with the service\'s "search failed" line', async () => {
    const { search, errors } = setup({ failEmbed: true });
    const outcome = await search({ query: 'leave policy', topK: TOP_K }, CALLER);
    const s = summarizeRecord(outcome);
    expect(s.embedFailures).toBe(1);
    expect(s.calls.ranking).toBe(0);
    expect(s.ok).toBe(false);
    expect(s.errorCode).toBe('SERVICE_UNAVAILABLE');
    expect(outcome.error).toMatchObject({
      code: 'SERVICE_UNAVAILABLE',
      status: 503,
      refused: [expect.objectContaining({ sourceId: 'clauses', code: 'SERVICE_UNAVAILABLE', status: 503 })],
    });
    expect(errors.filter((m) => /search failed/.test(m))).toHaveLength(1);
  });
});

describe('bench instrument — the pool seam, both ways a statement is sent', () => {
  const RANKING =
    'WITH vec AS (SELECT chunk_id, row_number() OVER (ORDER BY distance, chunk_id) AS pos FROM (SELECT chunk_id, ' +
    'embedding <=> $3 AS distance FROM t WHERE source_id = $1 AND generation = $2) ranked) SELECT 1';

  /** A base pool that counts checkouts and releases, and answers every statement after a turn of the event loop. */
  function countingBase({ fail } = {}) {
    const released = [];
    const sent = [];
    let checkouts = 0;
    const base = {
      async connect() {
        checkouts += 1;
        await new Promise((r) => setImmediate(r));
        return {
          async query(text) {
            sent.push(text);
            await new Promise((r) => setImmediate(r));
            if (fail !== undefined && text === fail) throw new Error('statement failed');
            return { rows: [] };
          },
          release: (err) => released.push(err),
        };
      },
    };
    return { base, released, sent, checkouts: () => checkouts };
  }

  /** The store's transaction shape: BEGIN, SET LOCAL statement_timeout, the statement, COMMIT, release. */
  async function inTransaction(pool) {
    const client = await pool.connect();
    await client.query('BEGIN');
    await client.query('SET LOCAL statement_timeout = 1000');
    await client.query(RANKING, ['s', 1, '[1]']);
    await client.query('COMMIT');
    client.release();
  }

  it('a held checkout: one checkout timed, the ranking statement inside the transaction is ranking, its own three statements are transaction, release passed through', async () => {
    const recorder = createSearchRecorder();
    const counted = countingBase();
    const pool = timedPool(counted.base, recorder);
    const { record, error } = await recorder.run({}, () => inTransaction(pool));
    expect(error).toBeUndefined();
    expect(record.calls.pool_wait).toBe(1);
    expect(record.calls.ranking).toBe(1);
    expect(record.calls.other_sql).toBe(3);
    expect(record.otherSqlKinds).toEqual({ transaction: 3 });
    expect(record.rankings.map((r) => r.shape.vectorLeg)).toEqual([true]);
    expect(counted.sent).toHaveLength(4);
    expect(counted.released).toEqual([undefined]);
  });

  it('a one-shot query: one checkout, one statement, released once — with the error when the statement fails', async () => {
    const recorder = createSearchRecorder();
    const counted = countingBase({ fail: 'SELECT broken' });
    const pool = timedPool(counted.base, recorder);
    const { record } = await recorder.run({}, async () => {
      await pool.query(RANKING, ['s', 1, '[1]']);
      await pool.query('SELECT broken').catch(() => undefined);
    });
    expect(record.calls.pool_wait).toBe(2);
    expect(record.calls.ranking).toBe(1);
    expect(record.calls.other_sql).toBe(1);
    expect(counted.released).toHaveLength(2);
    expect(counted.released[0]).toBeUndefined();
    expect(counted.released[1]).toBeInstanceOf(Error);
  });

  it('concurrent searches through one pool are each attributed their own checkouts and statements; a call outside any search is not recorded', async () => {
    const recorder = createSearchRecorder();
    const counted = countingBase();
    const pool = timedPool(counted.base, recorder);
    const [a, b] = await Promise.all([
      recorder.run({}, async () => {
        await inTransaction(pool);
        await inTransaction(pool);
      }),
      recorder.run({}, () => pool.query(RANKING, ['s', 1, '[1]'])),
      inTransaction(pool),
    ]);
    expect([a.record.calls.pool_wait, a.record.calls.ranking, a.record.calls.other_sql]).toEqual([2, 2, 6]);
    expect([b.record.calls.pool_wait, b.record.calls.ranking, b.record.calls.other_sql]).toEqual([1, 1, 0]);
    expect(counted.checkouts()).toBe(4);
    expect(counted.released).toHaveLength(4);
  });
});
