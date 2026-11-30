// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Per-search segment timing of a `search_knowledge` call over this store,
 * read entirely through seams the code already takes — nothing in `src/` of
 * this package or of `@objectstack/service-knowledge` is changed or patched:
 *
 * | segment            | seam                                                        |
 * |:-------------------|:------------------------------------------------------------|
 * | `embed`            | the adapter's `embedder` option (an `IEmbedder` wrapper)    |
 * | `pool_wait`        | the adapter's `pool` option (a `PgPoolLike` wrapper): each checkout, one-shot or held |
 * | `ranking`          | the same pool: the ranking statement's execution, one-shot or inside a transaction |
 * | `other_sql`        | the same pool: every other statement of a search, a transaction's own included |
 * | `visible_ids`      | the service's `dataEngine` option: the caller's readable ids |
 * | `permission_recheck` | the same engine: the re-read of every hit as the caller   |
 * | `system_read`      | the same engine: reads the service runs as the system       |
 * | `adapter`          | the adapter as registered with the service (a wrapper)      |
 *
 * The SCOPE PREDICATE is not a segment here: the store sends the record scope
 * as a conjunct of the ranking statement's one WHERE, so its cost is inside
 * `ranking` and no seam above can separate it. `run.mjs --isolate-scope`
 * derives it out of situ ({@link extractRankingWhere}); see README.md.
 *
 * Each search runs inside an `AsyncLocalStorage` store, so concurrent
 * searches through the same wrappers are attributed to the right search. A
 * segment is the SUM of the awaited calls of that kind in one search; the
 * service issues them one after another for one source, so with one source
 * they do not overlap.
 *
 * This module imports no workspace package: the unit test drives it over the
 * real adapter and service from source, `run.mjs` over their built `dist`.
 */

import { AsyncLocalStorage } from 'node:async_hooks';
import { performance } from 'node:perf_hooks';

/** The segments a search record carries, each a sum of milliseconds. */
export const SEGMENTS = Object.freeze([
  'embed',
  'pool_wait',
  'ranking',
  'other_sql',
  'visible_ids',
  'permission_recheck',
  'system_read',
  'other_engine',
]);

/** A fresh, empty record of one search. */
function emptyRecord(meta) {
  const ms = {};
  const calls = {};
  for (const name of SEGMENTS) {
    ms[name] = 0;
    calls[name] = 0;
  }
  return {
    meta,
    ms,
    calls,
    embedFailures: 0,
    /** One entry per `adapter.search` call: what it was asked, what it answered, how long it took. */
    adapterCalls: [],
    /** The ranking statements, in order: their shape, and (when kept) text and parameters. */
    rankings: [],
    /** Statement kinds sent outside the ranking statement, by kind. */
    otherSqlKinds: {},
  };
}

/**
 * The recorder every wrapper reports to. `run(meta, fn)` runs `fn` as one
 * search and answers `{ value, error, record, totalMs }`; a call made outside
 * any `run` is not recorded.
 */
export function createSearchRecorder({ keepStatements = false } = {}) {
  const als = new AsyncLocalStorage();
  return {
    keepStatements,
    current: () => als.getStore(),
    add(segment, ms) {
      const record = als.getStore();
      if (record === undefined) return;
      record.ms[segment] += ms;
      record.calls[segment] += 1;
    },
    async run(meta, fn) {
      const record = emptyRecord(meta);
      const started = performance.now();
      try {
        const value = await als.run(record, fn);
        return { value, record, totalMs: performance.now() - started };
      } catch (error) {
        return { error, record, totalMs: performance.now() - started };
      }
    },
  };
}

/** What a statement is, by the text the store sends. */
export function classifyStatement(text) {
  if (/\bAS distance\b/.test(text) && /\bWITH\s+(vec|cand)\s+AS\s*\(/.test(text)) return 'ranking';
  if (/SELECT generation, fingerprint, recipe_hash, dim, state FROM/.test(text)) return 'generations';
  if (text.includes('to_regclass')) return 'table_check';
  if (text.includes('FROM pg_extension')) return 'extension';
  if (/^\s*(BEGIN|COMMIT|ROLLBACK|SET LOCAL)\b/i.test(text)) return 'transaction';
  return 'other';
}

/**
 * The shape of a ranking statement: which legs it carries, and which scope
 * terms its WHERE holds. The flags are read from the statement text, so a
 * change of the store's SQL that this no longer recognises reads as `false`
 * everywhere — the unit test pins them against the real adapter.
 */
export function rankingShape(text) {
  return {
    vectorLeg: /\bvec\s+AS\s*\(/.test(text),
    keywordLeg: /\bkw\s+AS\s*\(/.test(text),
    organizationFilter: /organization_id = ANY\(/.test(text),
    recordScope: /source_record_id = ANY\(/.test(text),
    metadataScope: /jsonb_array_elements\(CASE jsonb_typeof\(/.test(text),
  };
}

/**
 * The passage table, the WHERE of the vector leg and the parameters it reads,
 * from one ranking statement and its parameters: the WHERE is everything the
 * store filters on (source, generation, organizations, record scope, metadata
 * filter) and references `$1` up to the parameter before the leg's `LIMIT`.
 * `undefined` when the statement has no vector leg or its text is not the
 * shape this reads (then `run.mjs --isolate-scope` says NOT MEASURED).
 */
export function extractRankingWhere(text, params) {
  const leg = /vec\s+AS\s*\([\s\S]*?FROM\s+(\S+)\s+WHERE\s+([\s\S]*?)\s*\)\s*ranked\s+WHERE\s+distance\s*<\s*1\s+ORDER BY distance, chunk_id LIMIT \$(\d+)\)/.exec(
    text,
  );
  if (leg === null) return undefined;
  const limitParam = Number(leg[3]);
  if (!Number.isInteger(limitParam) || limitParam < 3 || !Array.isArray(params) || params.length < limitParam) return undefined;
  return { table: leg[1], where: leg[2], params: params.slice(0, limitParam - 1) };
}

/**
 * An `IEmbedder` that times each `embed` call into `embed` and counts the
 * calls that throw. `dimensions`, `model` and `id` are read through, so the
 * store's fingerprint is the wrapped embedder's.
 */
export function timedEmbedder(embedder, recorder) {
  return {
    get id() {
      return embedder.id;
    },
    get dimensions() {
      return embedder.dimensions;
    },
    get model() {
      return embedder.model;
    },
    async embed(texts) {
      const started = performance.now();
      try {
        return await embedder.embed(texts);
      } catch (err) {
        const record = recorder.current();
        if (record !== undefined) record.embedFailures += 1;
        throw err;
      } finally {
        recorder.add('embed', performance.now() - started);
      }
    },
  };
}

/**
 * A checked-out connection whose `query` is timed into `ranking` or
 * `other_sql` by {@link classifyStatement} — the transaction's own `BEGIN`,
 * `SET LOCAL …` and `COMMIT` / `ROLLBACK` included, as `transaction` — and
 * whose `release` is the connection's own, called with what the caller passes.
 */
function timedClient(client, recorder) {
  return {
    async query(text, params) {
      const kind = classifyStatement(text);
      const started = performance.now();
      try {
        return await client.query(text, params);
      } finally {
        const ms = performance.now() - started;
        const record = recorder.current();
        if (record !== undefined) {
          if (kind === 'ranking') {
            recorder.add('ranking', ms);
            record.rankings.push({
              ms,
              shape: rankingShape(text),
              ...(recorder.keepStatements ? { text, params } : {}),
            });
          } else {
            recorder.add('other_sql', ms);
            record.otherSqlKinds[kind] = (record.otherSqlKinds[kind] ?? 0) + 1;
          }
        }
      }
    },
    release: (err) => client.release(err),
  };
}

/**
 * A `PgPoolLike` over `base` (a `poolFromPg(pg.Pool)`, or any pool of that
 * shape), timing BOTH ways the store sends a statement:
 *
 * - a one-shot `query`, taken apart as a pooled query is: a checkout (timed
 *   into `pool_wait`), the statement on that connection, the release — with
 *   the error, when the statement failed, as `pg.Pool#query` does;
 * - a checkout the store holds itself (`connect`, its transactions — the
 *   ranking statement runs in one once it carries a `SET LOCAL` time limit):
 *   the checkout timed into `pool_wait`, every statement on the connection
 *   timed as above, `release` passed through as the store calls it.
 *
 * `connectSession` (a build's builder lock, a connection outside the pool) is
 * passed through untimed: a search takes none.
 */
export function timedPool(base, recorder) {
  const checkout = async () => {
    const waitStarted = performance.now();
    try {
      return timedClient(await base.connect(), recorder);
    } finally {
      recorder.add('pool_wait', performance.now() - waitStarted);
    }
  };
  return {
    async query(text, params) {
      const client = await checkout();
      let failed;
      try {
        return await client.query(text, params);
      } catch (err) {
        failed = err instanceof Error ? err : new Error(String(err));
        throw err;
      } finally {
        client.release(failed);
      }
    },
    connect: checkout,
    ...(typeof base.connectSession === 'function' ? { connectSession: () => base.connectSession() } : {}),
  };
}

/**
 * What one `IDataEngine#find` of a search is for, by the arguments the
 * knowledge service passes (`knowledge-service.ts`): a read under a SYSTEM
 * context (freshness, verification) is `system_read`; as the caller, a read
 * of hits by `id $in` is the `permission_recheck`, a read of ids only with a
 * `limit` is `visible_ids` (the caller's readable records, before ranking).
 */
export function classifyEngineRead(query, options) {
  const ctx = (query && query.context) ?? (options && options.context);
  if (ctx && ctx.isSystem === true) return 'system_read';
  const where = query && query.where;
  const byIds = where && typeof where === 'object' && where.id && typeof where.id === 'object' && Array.isArray(where.id.$in);
  if (ctx && byIds) return 'permission_recheck';
  const fields = query && query.fields;
  if (ctx && Array.isArray(fields) && fields.length === 1 && fields[0] === 'id' && typeof query.limit === 'number') {
    return 'visible_ids';
  }
  return 'other_engine';
}

/**
 * The data engine the service is constructed with, with its `find` timed by
 * {@link classifyEngineRead}; every other member is the engine's own.
 */
export function timedEngine(engine, recorder) {
  return new Proxy(engine, {
    get(target, prop, receiver) {
      if (prop === 'find') {
        return async (object, query, options) => {
          const kind = classifyEngineRead(query, options);
          const started = performance.now();
          try {
            return await target.find(object, query, options);
          } finally {
            recorder.add(kind, performance.now() - started);
          }
        };
      }
      const value = Reflect.get(target, prop, target);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
}

/**
 * The adapter as the service sees it, recording each `search` call: the
 * `topK` it was asked (a refill round asks `topK × 20`), how many hits it
 * answered, how long it took. Every other member is the adapter's own.
 */
export function timedAdapter(adapter, recorder) {
  return Object.assign(Object.create(adapter), {
    async search(query, opts) {
      const started = performance.now();
      let answered;
      try {
        const hits = await adapter.search(query, opts);
        answered = hits.length;
        return hits;
      } finally {
        const record = recorder.current();
        if (record !== undefined) {
          record.adapterCalls.push({
            source: opts.source.name,
            asked: opts.topK,
            answered: answered ?? null,
            scoped: opts.scope !== undefined,
            ms: performance.now() - started,
          });
        }
      }
    },
  });
}

/**
 * What one finished search record says, flat: the segments, how many rounds
 * each source was searched (two = a refill ran), and the time no segment
 * accounts for (the service's own work, the tool's, the adapter's JS).
 */
export function summarizeRecord(outcome) {
  const { record, totalMs } = outcome;
  const roundsBySource = {};
  for (const call of record.adapterCalls) roundsBySource[call.source] = (roundsBySource[call.source] ?? 0) + 1;
  const rounds = Math.max(0, ...Object.values(roundsBySource));
  const accounted = SEGMENTS.reduce((sum, name) => sum + record.ms[name], 0);
  return {
    totalMs,
    ok: outcome.error === undefined,
    ...(outcome.error === undefined
      ? { hits: Array.isArray(outcome.value?.hits) ? outcome.value.hits.length : 0 }
      : { errorCode: outcome.error?.code ?? null, errorMessage: String(outcome.error?.message ?? outcome.error) }),
    refused: Array.isArray(outcome.value?.refused) ? outcome.value.refused.length : 0,
    ms: { ...record.ms },
    calls: { ...record.calls },
    embedFailures: record.embedFailures,
    adapterCalls: record.adapterCalls.length,
    rounds,
    refilled: rounds > 1,
    rankingShapes: record.rankings.map((r) => r.shape),
    otherSqlKinds: { ...record.otherSqlKinds },
    unaccountedMs: Math.max(0, totalMs - accounted),
  };
}

/** The nearest-rank percentile `p` (0–100) of `values`; `null` for none. */
export function percentile(values, p) {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const rank = Math.max(1, Math.ceil((p / 100) * sorted.length));
  return sorted[Math.min(rank, sorted.length) - 1];
}
