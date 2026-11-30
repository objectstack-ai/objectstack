// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A search the database fails is a coded refusal, never an empty answer, and
 * its ranking statement runs under PostgreSQL's own `statement_timeout`, set
 * with `SET LOCAL` in the statement's transaction. Runs everywhere: the
 * database is a double that answers the catalog reads and throws, where asked,
 * the errors `pg` throws (a SQLSTATE-coded `DatabaseError`, or the pool's own
 * uncoded wait timeout). The pins are codes, statuses and statement shapes;
 * nothing here waits on a clock.
 */

import { describe, expect, it } from 'vitest';
import type pg from 'pg';
import type { KnowledgeSource } from '@objectstack/spec/ai';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import { KnowledgeService } from '@objectstack/service-knowledge';
import { PgvectorKnowledgeAdapter, poolFromPg, type PgClientLike, type PgPoolLike } from '../index.js';
import { DEFAULT_POOL_MAX, POOL_MAX_ENV, STATEMENT_TIMEOUT_ENV, resolveStoreSettings } from '../plugin.js';
import { FakeEmbedder } from './live-pg.testkit.js';

const source = { name: 'policies', label: 'policies', adapter: 'pgvector', source: { kind: 'object', object: 'a', content: ['b'] } } as KnowledgeSource;

/** A `pg` `DatabaseError` as the server sends it: its SQLSTATE in `code`, a severity. */
function databaseError(sqlstate: string, message: string): Error {
  return Object.assign(new Error(message), { code: sqlstate, severity: 'ERROR' });
}

/** The error `pg-pool` throws when no connection frees up within `connectionTimeoutMillis`: no code at all. */
const poolWaitTimeout = (): Error => new Error('timeout exceeded when trying to connect');

interface Fault {
  /** Thrown by the ranking statement. */
  ranking?: () => Error;
  /** Thrown when a connection is taken for the ranking statement's transaction. */
  connect?: () => Error;
  /** Thrown by the read of the source's generations. */
  generations?: () => Error;
}

/**
 * A store with one active generation under `fingerprint()`, a table, and a
 * ranking that finds one passage, unless `fault` says what fails. It records
 * the statements run outside a transaction (`pooled`) and inside one (`inTx`).
 */
function store(fault: Fault = {}, fingerprint: () => string | undefined = () => 'fp') {
  const pooled: string[] = [];
  const inTx: string[] = [];
  const answer = async <R>(text: string): Promise<{ rows: R[] }> => {
    if (text.includes('FROM pg_extension')) return { rows: [{ schema: 'public', version: '0.8.0' }] as R[] };
    if (text.includes('to_regclass')) return { rows: [{ present: 'x' }] as R[] };
    if (/SELECT generation, fingerprint, recipe_hash, dim, state FROM/.test(text)) {
      if (fault.generations) throw fault.generations();
      return { rows: [{ generation: 1, fingerprint: fingerprint(), recipe_hash: 'rh', dim: 384, state: 'active' }] as R[] };
    }
    if (text.includes('AS distance')) {
      if (fault.ranking) throw fault.ranking();
      return {
        rows: [
          {
            chunk_id: 'c1', document_id: 'policies:r1', source_record_id: 'r1', content: 'granite quarry', title: null,
            metadata: {}, doc_hash: null, heading_path: null, vpos: 1, kpos: null,
          },
        ] as R[],
      };
    }
    return { rows: [] as R[] };
  };
  const client = (): PgClientLike => ({
    query: async <R>(text: string) => {
      inTx.push(text);
      return answer<R>(text);
    },
    release: () => undefined,
  });
  const pool: PgPoolLike = {
    query: async <R>(text: string) => {
      pooled.push(text);
      return answer<R>(text);
    },
    connect: async () => {
      if (fault.connect) throw fault.connect();
      return client();
    },
  };
  return { pool, pooled, inTx };
}

/** The same store reached through `poolFromPg`, as the plugin reaches a real `pg.Pool`. */
function throughPg(fault: Fault) {
  const inner = store(fault);
  const fakePg = {
    query: (text: string) => inner.pool.query(text),
    connect: async () => {
      const c = await inner.pool.connect();
      return { query: (text: string) => c.query(text), release: () => undefined };
    },
    options: {},
  } as unknown as pg.Pool;
  return { ...inner, pool: poolFromPg(fakePg) };
}

async function refusalOf(adapter: PgvectorKnowledgeAdapter): Promise<Record<string, unknown> | undefined> {
  return adapter.search('granite', { source, topK: 3, index: { fingerprint: 'fp' } }).then(
    () => undefined,
    (err: unknown) => err as Record<string, unknown>,
  );
}

describe('knowledge-pgvector: the ranking statement runs under statement_timeout', () => {
  it('runs in a transaction of its own, SET LOCAL statement_timeout first, the default 10000 ms', async () => {
    const db = store();
    const adapter = new PgvectorKnowledgeAdapter({ pool: db.pool, embedder: new FakeEmbedder() });

    const hits = await adapter.search('granite', { source, topK: 3, index: { fingerprint: 'fp' } });

    expect(hits.map((h) => h.documentId)).toEqual(['policies:r1']);
    expect(db.inTx).toHaveLength(4);
    expect(db.inTx[0]).toBe('BEGIN');
    expect(db.inTx[1]).toBe('SET LOCAL statement_timeout = 10000');
    expect(db.inTx[2]).toContain('AS distance');
    expect(db.inTx[3]).toBe('COMMIT');
    // The ranking statement never runs on a pooled connection outside that transaction.
    expect(db.pooled.some((text) => text.includes('AS distance'))).toBe(false);
  });

  it('takes the limit it is given', async () => {
    const db = store();
    const adapter = new PgvectorKnowledgeAdapter({ pool: db.pool, embedder: new FakeEmbedder(), statementTimeoutMs: 2500 });
    await adapter.search('granite', { source, topK: 3, index: { fingerprint: 'fp' } });
    expect(db.inTx[1]).toBe('SET LOCAL statement_timeout = 2500');
  });

  it('refuses a limit that is not a positive integer at construction', () => {
    for (const statementTimeoutMs of [0, -1, 1.5, Number.NaN]) {
      expect(() => new PgvectorKnowledgeAdapter({ pool: store().pool, embedder: new FakeEmbedder(), statementTimeoutMs })).toThrow(
        RangeError,
      );
    }
  });
});

describe('knowledge-pgvector: a failed search is a coded refusal', () => {
  it('a statement past statement_timeout (57014) is TIMEOUT (504), rolled back, the driver text kept out of the message', async () => {
    const db = store({ ranking: () => databaseError('57014', 'canceling statement due to statement timeout') });
    const adapter = new PgvectorKnowledgeAdapter({ pool: db.pool, embedder: new FakeEmbedder() });

    const err = await refusalOf(adapter);

    expect(err).toMatchObject({ code: 'TIMEOUT', status: 504 });
    expect(String(err?.message)).toContain("Knowledge source 'policies' was not searched");
    expect(String(err?.message)).not.toContain('canceling statement');
    expect(String(err?.remedy)).toContain('57014');
    expect(String(err?.remedy)).toContain(STATEMENT_TIMEOUT_ENV);
    expect(db.inTx.slice(-1)).toEqual(['ROLLBACK']);
  });

  it('a cancelled statement (57014, a cancel request) is TIMEOUT (504) too: judged by SQLSTATE, never by the server text', async () => {
    const db = store({ ranking: () => databaseError('57014', '由于用户请求而正在取消语句') });
    const err = await refusalOf(new PgvectorKnowledgeAdapter({ pool: db.pool, embedder: new FakeEmbedder() }));
    expect(err).toMatchObject({ code: 'TIMEOUT', status: 504 });
  });

  it("the pool's wait timing out (an error with no code, through poolFromPg) is SERVICE_UNAVAILABLE (503)", async () => {
    const db = throughPg({ connect: poolWaitTimeout });
    const err = await refusalOf(new PgvectorKnowledgeAdapter({ pool: db.pool, embedder: new FakeEmbedder() }));
    expect(err).toMatchObject({ code: 'SERVICE_UNAVAILABLE', status: 503 });
    expect(String(err?.remedy)).toContain(POOL_MAX_ENV);
    expect(String(err?.remedy)).toContain('timeout exceeded when trying to connect');
  });

  it("the pool's wait timing out on a pooled read (the source's generations) is SERVICE_UNAVAILABLE (503)", async () => {
    const db = throughPg({ generations: poolWaitTimeout });
    const err = await refusalOf(new PgvectorKnowledgeAdapter({ pool: db.pool, embedder: new FakeEmbedder() }));
    expect(err).toMatchObject({ code: 'SERVICE_UNAVAILABLE', status: 503 });
  });

  it('too many connections (53300) is SERVICE_UNAVAILABLE (503), naming max_connections to the operator', async () => {
    const db = store({ connect: () => databaseError('53300', 'sorry, too many clients already') });
    const err = await refusalOf(new PgvectorKnowledgeAdapter({ pool: db.pool, embedder: new FakeEmbedder() }));
    expect(err).toMatchObject({ code: 'SERVICE_UNAVAILABLE', status: 503 });
    expect(String(err?.remedy)).toContain('max_connections');
  });

  it('a connection that ends mid-statement (57P01, admin shutdown) is SERVICE_UNAVAILABLE (503)', async () => {
    const db = store({ ranking: () => databaseError('57P01', 'terminating connection due to administrator command') });
    const err = await refusalOf(new PgvectorKnowledgeAdapter({ pool: db.pool, embedder: new FakeEmbedder() }));
    expect(err).toMatchObject({ code: 'SERVICE_UNAVAILABLE', status: 503 });
  });

  it('any other database error (42P01) is DATABASE_ERROR (500)', async () => {
    const db = store({ ranking: () => databaseError('42P01', 'relation "x" does not exist') });
    const err = await refusalOf(new PgvectorKnowledgeAdapter({ pool: db.pool, embedder: new FakeEmbedder() }));
    expect(err).toMatchObject({ code: 'DATABASE_ERROR', status: 500 });
  });

  it("an error that is not the database's (the embedder's) is passed on as it is", async () => {
    const db = store();
    const embedder = new FakeEmbedder();
    const thrown = new Error('embedding provider unreachable');
    embedder.embed = async () => {
      throw thrown;
    };
    const err = await refusalOf(new PgvectorKnowledgeAdapter({ pool: db.pool, embedder }));
    expect(err).toBe(thrown);
  });

  it('through KnowledgeService: the caller is refused TIMEOUT, not answered an empty hit list', async () => {
    let searched: string | undefined;
    const db = store({ ranking: () => databaseError('57014', 'canceling statement due to statement timeout') }, () => searched);
    const adapter = new PgvectorKnowledgeAdapter({ pool: db.pool, embedder: new FakeEmbedder() });
    const search = adapter.search.bind(adapter);
    adapter.search = (query, opts) => {
      searched = opts.index?.fingerprint;
      return search(query, opts);
    };
    const svc = new KnowledgeService({});
    svc.registerAdapter('pgvector', adapter);
    svc.registerSource(source);

    const answer = await svc.search('granite', { topK: 3, executionContext: { isSystem: true } as unknown as ExecutionContext }).then(
      (hits) => ({ hits }),
      (err: unknown) => ({ err: err as Record<string, unknown> }),
    );

    expect(answer).toMatchObject({ err: { code: 'TIMEOUT', status: 504 } });
  });
});

describe('knowledge-pgvector: the pool size and the time limit are settings', () => {
  it('reads OS_KNOWLEDGE_POOL_MAX and OS_KNOWLEDGE_STATEMENT_TIMEOUT_MS; a plugin option wins; unset or blank keeps the default', () => {
    expect(resolveStoreSettings({ env: {} })).toMatchObject({ poolMax: DEFAULT_POOL_MAX, statementTimeoutMs: 10000 });
    expect(DEFAULT_POOL_MAX).toBe(20);
    expect(resolveStoreSettings({ env: { [POOL_MAX_ENV]: ' ', [STATEMENT_TIMEOUT_ENV]: '' } })).toMatchObject({
      poolMax: 20,
      statementTimeoutMs: 10000,
    });
    expect(resolveStoreSettings({ env: { [POOL_MAX_ENV]: '12', [STATEMENT_TIMEOUT_ENV]: '3000' } })).toMatchObject({
      poolMax: 12,
      statementTimeoutMs: 3000,
      from: { poolMax: POOL_MAX_ENV, statementTimeoutMs: STATEMENT_TIMEOUT_ENV },
    });
    expect(resolveStoreSettings({ poolMax: 6, statementTimeoutMs: 800, env: { [POOL_MAX_ENV]: '12' } })).toMatchObject({
      poolMax: 6,
      statementTimeoutMs: 800,
    });
  });

  it('refuses a setting that is not a positive integer, naming it', () => {
    for (const raw of ['0', '-3', '1e3', '0x10', '12.0', 'ten']) {
      expect(() => resolveStoreSettings({ env: { [POOL_MAX_ENV]: raw } })).toThrow(POOL_MAX_ENV);
      expect(() => resolveStoreSettings({ env: { [STATEMENT_TIMEOUT_ENV]: raw } })).toThrow(STATEMENT_TIMEOUT_ENV);
    }
    expect(() => resolveStoreSettings({ poolMax: 0, env: {} })).toThrow('poolMax');
  });
});
