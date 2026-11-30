#!/usr/bin/env node
// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * knowledge-pgvector search bench: real `search_knowledge` calls over a real
 * KnowledgeService, this store and ObjectQL + SqlDriver, on any PostgreSQL
 * with pgvector, timed per segment (`instrument.mjs`) at each record-scope
 * fraction × concurrency. README.md beside this file is the manual.
 *
 *   node packages/plugins/knowledge-pgvector/bench/run.mjs --pg-url postgres://… [flags]
 *
 * Nothing here is published (the package's `files` is `dist`, README, CHANGELOG).
 */

import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import { dirname, resolve } from 'node:path';
import { performance } from 'node:perf_hooks';

import { parseArgs } from 'node:util';
import pg from 'pg';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { KnowledgeService, createKnowledgeTools } from '@objectstack/service-knowledge';
import {
  SEGMENTS,
  createSearchRecorder,
  extractRankingWhere,
  percentile,
  summarizeRecord,
  timedAdapter,
  timedEmbedder,
  timedEngine,
  timedPool,
} from './instrument.mjs';

const USAGE = `usage: node bench/run.mjs --pg-url URL [flags]   (see bench/README.md)

  --pg-url URL               PostgreSQL with pgvector available        [$OS_BENCH_PG_URL]
  --passages N               passages (one record each) to seed       [2000]
  --dims N                   embedding width                           [1024]
  --units N                  parent units the passages spread over    [100]
  --scopes LIST              scope fractions in %, and/or "none"       [1,10,30,100,none]
  --concurrency LIST         closed-loop clients                       [1,5,10,20]
  --searches N               timed searches per cell                   [100]
  --searches-per-question N  searches one simulated question issues    [1]
  --top-k N                  search_knowledge topK                     [5]
  --granularity chunk|record                                           [chunk]
  --group-by FIELD           groupBy (implies record granularity; "unit" is the seeded one)
  --cache warm|cold          warm: an untimed pass first; cold: fresh pool, none  [warm]
  --warmup N                 untimed searches per cell when warm       [20]
  --pool-max N               the store's pool size (plugin default 4)  [4]
  --connect-timeout-ms N     the store's pool checkout timeout         [5000]
  --embedder fake|openai     fake: hashed bag of words, in process     [fake]
  --queries FILE             JSON array of question strings (default: synthetic)
  --isolate-scope            after each scoped cell, the derived scope-predicate pass
  --isolate-repeats N        repeats of each isolation statement       [5]
  --dataset NAME             schema tag; the run uses os_kbench_NAME(_k)  [p<passages>_d<dims>]
  --reuse                    keep an already seeded dataset of that name
  --keep                     do not drop the dataset at the end
  --samples                  write every search's record into the JSON
  --out FILE                 the JSON result                          [$TMPDIR/os-kbench/<dataset>-<cache>.json]
  --seed N                   PRNG seed                                 [38719]`;

// ── Arguments ────────────────────────────────────────────────────────

const { values: args } = parseArgs({
  options: {
    'pg-url': { type: 'string' },
    passages: { type: 'string', default: '2000' },
    dims: { type: 'string', default: '1024' },
    units: { type: 'string', default: '100' },
    scopes: { type: 'string', default: '1,10,30,100,none' },
    concurrency: { type: 'string', default: '1,5,10,20' },
    searches: { type: 'string', default: '100' },
    'searches-per-question': { type: 'string', default: '1' },
    'top-k': { type: 'string', default: '5' },
    granularity: { type: 'string', default: 'chunk' },
    'group-by': { type: 'string' },
    cache: { type: 'string', default: 'warm' },
    warmup: { type: 'string', default: '20' },
    'pool-max': { type: 'string', default: '4' },
    'connect-timeout-ms': { type: 'string', default: '5000' },
    embedder: { type: 'string', default: 'fake' },
    queries: { type: 'string' },
    'isolate-scope': { type: 'boolean', default: false },
    'isolate-repeats': { type: 'string', default: '5' },
    dataset: { type: 'string' },
    reuse: { type: 'boolean', default: false },
    keep: { type: 'boolean', default: false },
    samples: { type: 'boolean', default: false },
    out: { type: 'string' },
    seed: { type: 'string', default: '38719' },
    help: { type: 'boolean', default: false },
  },
  strict: true,
});

if (args.help) {
  console.log(USAGE);
  process.exit(0);
}

function fail(message) {
  console.error(`bench: ${message}\n\n${USAGE}`);
  process.exit(2);
}

function positiveInt(name) {
  const n = Number(args[name]);
  if (!Number.isInteger(n) || n < 1) fail(`--${name} must be a positive integer, got '${args[name]}'.`);
  return n;
}

function intList(name) {
  return args[name].split(',').map((s) => {
    const n = Number(s.trim());
    if (!Number.isInteger(n) || n < 1) fail(`--${name} takes positive integers, got '${s}'.`);
    return n;
  });
}

const PG_URL = args['pg-url'] ?? process.env.OS_BENCH_PG_URL;
if (!PG_URL || !/^postgres(ql)?:\/\//i.test(PG_URL)) fail('--pg-url (or OS_BENCH_PG_URL) must be a postgres:// URL.');
const PASSAGES = positiveInt('passages');
const DIMS = positiveInt('dims');
const UNITS = positiveInt('units');
const SEARCHES = positiveInt('searches');
const PER_QUESTION = positiveInt('searches-per-question');
const TOP_K = positiveInt('top-k');
const POOL_MAX = positiveInt('pool-max');
const CONNECT_TIMEOUT_MS = positiveInt('connect-timeout-ms');
const ISOLATE_REPEATS = positiveInt('isolate-repeats');
const CONCURRENCY = intList('concurrency');
const SCOPES = args.scopes.split(',').map((s) => {
  const t = s.trim();
  if (t === 'none') return 'none';
  const n = Number(t);
  if (!Number.isFinite(n) || n <= 0 || n > 100) fail(`--scopes takes percentages in (0, 100] or "none", got '${s}'.`);
  return n;
});
if (!['chunk', 'record'].includes(args.granularity)) fail(`--granularity is chunk or record, got '${args.granularity}'.`);
if (!['warm', 'cold'].includes(args.cache)) fail(`--cache is warm or cold, got '${args.cache}'.`);
if (!['fake', 'openai'].includes(args.embedder)) fail(`--embedder is fake or openai, got '${args.embedder}'.`);
const WARMUP = args.cache === 'warm' ? Number(args.warmup) : 0;
if (!Number.isInteger(WARMUP) || WARMUP < 0) fail(`--warmup must be a non-negative integer, got '${args.warmup}'.`);
const DATASET = args.dataset ?? `p${PASSAGES}_d${DIMS}`;
if (!/^[a-z0-9_]{1,40}$/.test(DATASET)) fail(`--dataset must match [a-z0-9_]{1,40}, got '${DATASET}'.`);
const OBJECT_SCHEMA = `os_kbench_${DATASET}`;
const KNOWLEDGE_SCHEMA = `os_kbench_${DATASET}_k`;
const OUT = resolve(args.out ?? resolve(os.tmpdir(), 'os-kbench', `${DATASET}-${args.cache}.json`));

// ── Deterministic data ───────────────────────────────────────────────

/** mulberry32: a small seeded PRNG, so two runs of one dataset name seed the same text. */
function prng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const random = prng(Number(args.seed));
const VOCABULARY = Array.from({ length: 3000 }, (_, i) => `term${i.toString(36)}x`);
const pick = () => VOCABULARY[Math.floor(Math.pow(random(), 1.6) * VOCABULARY.length)];
const words = (n) => Array.from({ length: n }, pick).join(' ');

const UNIT_OBJECT = 'kbench_unit';
const CLAUSE_OBJECT = 'kbench_clause';
const UNIT_DEF = {
  name: UNIT_OBJECT,
  label: 'Bench unit',
  fields: { name: { name: 'name', type: 'text' } },
};
const CLAUSE_DEF = {
  name: CLAUSE_OBJECT,
  label: 'Bench clause',
  fields: {
    title: { name: 'title', type: 'text' },
    body: { name: 'body', type: 'textarea' },
    unit: { name: 'unit', type: 'lookup', reference: UNIT_OBJECT },
  },
};
const SOURCE = {
  name: 'kbench_clauses',
  label: 'Bench clauses',
  adapter: 'pgvector',
  source: { kind: 'object', object: CLAUSE_OBJECT, content: ['title', 'body'], metadataFields: ['unit'] },
};
const unitId = (i) => `u${String(i).padStart(4, '0')}`;

// ── Embedders ────────────────────────────────────────────────────────

/** In-process: each word hashed into a slot, unit length. Costs CPU only — no network, no failure. */
function fakeEmbedder(dimensions) {
  const vector = (text) => {
    const v = new Float64Array(dimensions);
    for (const word of text.toLowerCase().split(/[^a-z0-9]+/)) {
      if (word === '') continue;
      v[createHash('sha256').update(word).digest().readUInt32BE(0) % dimensions] += 1;
    }
    const norm = Math.hypot(...v);
    return Array.from(v, (x) => (norm === 0 ? 0 : x / norm));
  };
  return { id: 'kbench-fake', dimensions, model: `kbench-fake-bow-${dimensions}`, embed: async (texts) => texts.map(vector) };
}

/** An OpenAI-compatible `/embeddings` endpoint: OS_BENCH_EMBEDDER_URL, _MODEL, _API_KEY. */
function openAiEmbedder(dimensions) {
  const url = process.env.OS_BENCH_EMBEDDER_URL;
  const model = process.env.OS_BENCH_EMBEDDER_MODEL;
  if (!url || !model) fail('--embedder openai needs OS_BENCH_EMBEDDER_URL and OS_BENCH_EMBEDDER_MODEL.');
  const key = process.env.OS_BENCH_EMBEDDER_API_KEY;
  return {
    id: 'kbench-openai',
    dimensions,
    model,
    async embed(texts) {
      const res = await fetch(`${url.replace(/\/$/, '')}/embeddings`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...(key ? { authorization: `Bearer ${key}` } : {}) },
        body: JSON.stringify({ model, input: texts, dimensions }),
      });
      if (!res.ok) throw new Error(`embedder answered HTTP ${res.status}`);
      const body = await res.json();
      return body.data.sort((a, b) => a.index - b.index).map((d) => d.embedding);
    },
  };
}

// ── Machine shape ────────────────────────────────────────────────────

async function machineShape(pool) {
  const one = async (sql) => (await pool.query(sql)).rows[0];
  const setting = async (name) => (await one(`SELECT current_setting('${name}') AS v`)).v;
  const ext = await one(`SELECT extversion FROM pg_extension WHERE extname = 'vector'`).catch(() => undefined);
  return {
    client: {
      node: process.version,
      platform: `${os.platform()} ${os.release()}`,
      cpus: os.cpus().length,
      cpuModel: os.cpus()[0]?.model ?? null,
      memoryGiB: Math.round((os.totalmem() / 2 ** 30) * 10) / 10,
    },
    server: {
      version: (await one('SELECT version() AS v')).v,
      pgvector: ext?.extversion ?? null,
      shared_buffers: await setting('shared_buffers'),
      work_mem: await setting('work_mem'),
      effective_cache_size: await setting('effective_cache_size'),
      max_connections: await setting('max_connections'),
      max_parallel_workers_per_gather: await setting('max_parallel_workers_per_gather'),
      host: new URL(PG_URL).hostname,
    },
  };
}

// ── Seeding ──────────────────────────────────────────────────────────

async function tableRows(pool, schema, table) {
  const found = await pool.query('SELECT to_regclass($1) AS t', [`"${schema}"."${table}"`]);
  if (found.rows[0].t === null) return undefined;
  return Number((await pool.query(`SELECT count(*)::int AS n FROM "${schema}"."${table}"`)).rows[0].n);
}

async function seed(driver) {
  const units = Array.from({ length: UNITS }, (_, i) => ({ id: unitId(i), name: `Unit ${i}` }));
  await driver.bulkCreate(UNIT_OBJECT, units);
  const batch = 1000;
  for (let from = 0; from < PASSAGES; from += batch) {
    const rows = [];
    for (let i = from; i < Math.min(PASSAGES, from + batch); i++) {
      rows.push({ id: `c${String(i).padStart(7, '0')}`, title: `Clause ${i} ${words(3)}`, body: words(55), unit: unitId(i % UNITS) });
    }
    await driver.bulkCreate(CLAUSE_OBJECT, rows);
  }
}

// ── Questions and scopes ─────────────────────────────────────────────

function questions() {
  if (args.queries) {
    const list = JSON.parse(readFileSync(resolve(args.queries), 'utf8'));
    if (!Array.isArray(list) || list.length === 0 || !list.every((q) => typeof q === 'string' && q.trim() !== '')) {
      fail(`--queries must name a JSON array of non-empty strings.`);
    }
    return list;
  }
  return Array.from({ length: 200 }, () => words(6));
}

/** The scope entry of a fraction: the first ceil(f × units) units — each unit holds the same share of passages. */
function scopeFor(fraction) {
  if (fraction === 'none') return undefined;
  const n = Math.max(1, Math.ceil((fraction / 100) * UNITS));
  const ids = Array.from({ length: n }, (_, i) => unitId(i));
  const entries = [];
  for (let i = 0; i < ids.length; i += 500) entries.push({ object: UNIT_OBJECT, ids: ids.slice(i, i + 500) });
  return entries;
}

// ── One cell ─────────────────────────────────────────────────────────

const CALLER = { userId: 'kbench_reader', isSystem: false };

async function runCell({ tools, recorder, scopeFraction, concurrency, qs, total, timed, logCounts }) {
  const scope = scopeFor(scopeFraction);
  const outcomes = [];
  let issued = 0;
  let questionsAsked = 0;
  const logBefore = { ...logCounts };
  const started = performance.now();
  const worker = async (w) => {
    for (;;) {
      if (issued >= total) return;
      const question = qs[(questionsAsked++ + w * 7) % qs.length];
      for (let s = 0; s < PER_QUESTION && issued < total; s++) {
        issued += 1;
        const input = {
          query: question,
          topK: TOP_K,
          ...(scope ? { scope } : {}),
          ...(args.granularity === 'record' ? { granularity: 'record' } : {}),
          ...(args['group-by'] ? { groupBy: args['group-by'] } : {}),
        };
        const outcome = await recorder.run({ scope: scopeFraction, concurrency }, () => tools.searchKnowledge(input, CALLER));
        if (timed) outcomes.push({ outcome, summary: summarizeRecord(outcome) });
      }
    }
  };
  await Promise.all(Array.from({ length: concurrency }, (_, w) => worker(w)));
  return {
    outcomes,
    wallMs: performance.now() - started,
    questions: questionsAsked,
    logDelta: Object.fromEntries(Object.entries(logCounts).map(([k, v]) => [k, v - (logBefore[k] ?? 0)])),
  };
}

function stats(values) {
  const n = values.length;
  return {
    n,
    p50: round(percentile(values, 50)),
    p95: round(percentile(values, 95)),
    max: round(n === 0 ? null : Math.max(...values)),
    mean: round(n === 0 ? null : values.reduce((a, b) => a + b, 0) / n),
  };
}

function round(x) {
  return x === null || x === undefined ? null : Math.round(x * 100) / 100;
}

function summarizeCell(cell, scopeFraction, concurrency) {
  const all = cell.outcomes.map((o) => o.summary);
  const ok = all.filter((s) => s.ok);
  const failed = all.filter((s) => !s.ok);
  const segments = {};
  for (const name of SEGMENTS) segments[name] = stats(ok.map((s) => s.ms[name]));
  const calls = {};
  for (const name of SEGMENTS) calls[name] = stats(ok.map((s) => s.calls[name]));
  const errorCodes = {};
  for (const s of failed) errorCodes[s.errorCode ?? 'UNCODED'] = (errorCodes[s.errorCode ?? 'UNCODED'] ?? 0) + 1;
  const shapes = ok.flatMap((s) => s.rankingShapes);
  return {
    scope: scopeFraction === 'none' ? 'none' : `${scopeFraction}%`,
    concurrency,
    samples: all.length,
    succeeded: ok.length,
    failed: failed.length,
    errorCodes,
    refusedSearches: ok.filter((s) => s.refused > 0).length,
    emptyAnswers: ok.filter((s) => s.hits === 0).length,
    throughputPerSec: round((all.length / cell.wallMs) * 1000),
    questions: cell.questions,
    searchesPerQuestion: PER_QUESTION,
    totalMs: stats(ok.map((s) => s.totalMs)),
    hits: stats(ok.map((s) => s.hits)),
    segmentsMs: segments,
    segmentCalls: calls,
    unaccountedMs: stats(ok.map((s) => s.unaccountedMs)),
    backfillShare: ok.length === 0 ? null : round(ok.filter((s) => s.refilled).length / ok.length),
    adapterCalls: stats(ok.map((s) => s.adapterCalls)),
    embedFailures: all.reduce((sum, s) => sum + s.embedFailures, 0),
    rankingStatements: {
      total: shapes.length,
      withKeywordLeg: shapes.filter((s) => s.keywordLeg).length,
      withMetadataScope: shapes.filter((s) => s.metadataScope).length,
      withRecordScope: shapes.filter((s) => s.recordScope).length,
    },
    serviceLog: cell.logDelta,
  };
}

// ── The derived scope-predicate pass ────────────────────────────────

/**
 * Out of situ, serially, on one connection: the cell's last ranking
 * statement, the same WHERE as a bare count, and the source+generation WHERE
 * as a bare count, each `ISOLATE_REPEATS` times, timed by the server
 * (`EXPLAIN (ANALYZE, TIMING OFF)` "Execution Time"). scope ≈ where − base;
 * the rest of the ranking ≈ ranking − where. The plans' top scan nodes are
 * recorded so a reader sees whether the three read the table the same way.
 */
async function isolateScope(adminPool, statement) {
  const parts = statement && extractRankingWhere(statement.text, statement.params);
  if (!parts) {
    return { status: 'NOT MEASURED', reason: 'no ranking statement with a recognised vector leg was captured for this cell' };
  }
  const client = await adminPool.connect();
  try {
    const explain = async (sql, params) => {
      const times = [];
      let scan;
      for (let i = 0; i < ISOLATE_REPEATS; i++) {
        const plan = (await client.query(`EXPLAIN (ANALYZE, TIMING OFF, BUFFERS, FORMAT JSON) ${sql}`, params)).rows[0]['QUERY PLAN'][0];
        times.push(plan['Execution Time']);
        scan = scanNodes(plan.Plan);
      }
      return { ms: stats(times), scans: scan };
    };
    const ranking = await explain(statement.text, statement.params);
    const where = await explain(`SELECT count(*) FROM ${parts.table} WHERE ${parts.where}`, parts.params);
    const base = await explain(`SELECT count(*) FROM ${parts.table} WHERE source_id = $1 AND generation = $2`, parts.params.slice(0, 2));
    const rows = async (sql, params) => Number((await client.query(sql, params)).rows[0].n);
    return {
      status: 'DERIVED',
      method: 'paired predicate-only statements, serial, after the load pass; server Execution Time (EXPLAIN ANALYZE, TIMING OFF)',
      rowsInSourceGeneration: await rows(`SELECT count(*)::int AS n FROM ${parts.table} WHERE source_id = $1 AND generation = $2`, parts.params.slice(0, 2)),
      rowsInScope: await rows(`SELECT count(*)::int AS n FROM ${parts.table} WHERE ${parts.where}`, parts.params),
      rankingStatementMs: ranking.ms,
      scopedCountMs: where.ms,
      baseCountMs: base.ms,
      scopePredicateMsP50: round(where.ms.p50 - base.ms.p50),
      rankingBeyondPredicateMsP50: round(ranking.ms.p50 - where.ms.p50),
      scans: { ranking: ranking.scans, scopedCount: where.scans, baseCount: base.scans },
    };
  } finally {
    client.release();
  }
}

function scanNodes(node, out = []) {
  if (!node) return out;
  if (/Scan/.test(node['Node Type']) && node['Relation Name']) out.push(`${node['Node Type']} on ${node['Relation Name']}`);
  for (const child of node.Plans ?? []) scanNodes(child, out);
  return out;
}

async function tableIo(pool) {
  const r = await pool.query(
    `SELECT coalesce(sum(heap_blks_read), 0)::bigint AS read, coalesce(sum(heap_blks_hit), 0)::bigint AS hit
       FROM pg_statio_user_tables WHERE schemaname = $1`,
    [KNOWLEDGE_SCHEMA],
  );
  return { read: Number(r.rows[0].read), hit: Number(r.rows[0].hit) };
}

// ── Main ─────────────────────────────────────────────────────────────

async function main() {
  const { PgvectorKnowledgeAdapter, poolFromPg, vectorTable } = await import('../dist/index.mjs').catch((err) => {
    fail(`cannot load ../dist/index.mjs (${err.message}) — build first: pnpm --filter '@objectstack/knowledge-pgvector...' build`);
  });
  const adminPool = new pg.Pool({ connectionString: PG_URL, max: 2 });
  const shape = await machineShape(adminPool);
  console.error(`bench: ${shape.server.version.split(',')[0]} · pgvector ${shape.server.pgvector ?? 'not installed'} · dataset ${DATASET}`);

  const existing = await tableRows(adminPool, OBJECT_SCHEMA, CLAUSE_OBJECT);
  const reused = args.reuse && existing === PASSAGES;
  if (!reused) {
    await adminPool.query(`DROP SCHEMA IF EXISTS "${OBJECT_SCHEMA}" CASCADE`);
    await adminPool.query(`DROP SCHEMA IF EXISTS "${KNOWLEDGE_SCHEMA}" CASCADE`);
    await adminPool.query(`CREATE SCHEMA "${OBJECT_SCHEMA}"`);
  }

  const driver = new SqlDriver({ client: 'pg', connection: PG_URL, searchPath: [OBJECT_SCHEMA] });
  await driver.initObjects([UNIT_DEF, CLAUSE_DEF]);
  const engine = new ObjectQL();
  engine.registerDriver(driver, true);
  await engine.init();
  engine.registry.registerObject(UNIT_DEF, 'com.objectstack.bench.knowledge-pgvector');
  engine.registry.registerObject(CLAUSE_DEF, 'com.objectstack.bench.knowledge-pgvector');

  let seedMs = 0;
  if (!reused) {
    const t = performance.now();
    await seed(driver);
    seedMs = performance.now() - t;
    console.error(`bench: seeded ${PASSAGES} clauses over ${UNITS} units in ${(seedMs / 1000).toFixed(1)} s`);
  }

  const recorder = createSearchRecorder({ keepStatements: args['isolate-scope'] });
  const embedder = args.embedder === 'openai' ? openAiEmbedder(DIMS) : fakeEmbedder(DIMS);
  const logCounts = { error: 0, warn: 0, searchFailed: 0 };
  const logger = {
    debug: () => undefined,
    info: () => undefined,
    warn: (m) => {
      logCounts.warn += 1;
      if (process.env.OS_BENCH_VERBOSE) console.error(`[warn] ${m}`);
    },
    error: (m) => {
      logCounts.error += 1;
      if (/search failed/.test(String(m))) logCounts.searchFailed += 1;
      console.error(`[error] ${m}`);
    },
  };

  const makeStore = () => {
    const storePool = new pg.Pool({ connectionString: PG_URL, max: POOL_MAX, connectionTimeoutMillis: CONNECT_TIMEOUT_MS });
    storePool.on('error', () => undefined);
    const adapter = new PgvectorKnowledgeAdapter({
      id: 'pgvector',
      pool: timedPool(poolFromPg(storePool), recorder),
      embedder: timedEmbedder(embedder, recorder),
      schema: KNOWLEDGE_SCHEMA,
      logger,
    });
    const svc = new KnowledgeService({ dataEngine: timedEngine(engine, recorder), logger });
    svc.registerAdapter('pgvector', timedAdapter(adapter, recorder));
    svc.registerSource(SOURCE);
    return { storePool, adapter, svc, tools: createKnowledgeTools(svc) };
  };

  let store = makeStore();
  const buildStarted = performance.now();
  const build = await store.svc.reindexSource(SOURCE.name);
  const buildMs = performance.now() - buildStarted;
  if (!build.ok) throw new Error(`the build of the bench source failed: ${JSON.stringify(build)}`);
  const indexed = await tableRows(adminPool, KNOWLEDGE_SCHEMA, vectorTable(DIMS)).catch(() => undefined);
  await adminPool.query(`ANALYZE "${OBJECT_SCHEMA}"."${CLAUSE_OBJECT}"`);
  await adminPool.query(`ANALYZE`).catch(() => undefined);
  console.error(`bench: build ${JSON.stringify({ indexed: build.indexed, skipped: build.skipped })} in ${(buildMs / 1000).toFixed(1)} s`);

  const qs = questions();
  const cells = [];
  for (const scopeFraction of SCOPES) {
    for (const concurrency of CONCURRENCY) {
      if (args.cache === 'cold') {
        // A fresh pool and no untimed pass: new connections, no prepared state in this process.
        await store.adapter.close().catch(() => undefined);
        await store.storePool.end().catch(() => undefined);
        store = makeStore();
      }
      if (WARMUP > 0) {
        await runCell({ tools: store.tools, recorder, scopeFraction, concurrency, qs, total: WARMUP, timed: false, logCounts });
      }
      const ioBefore = await tableIo(adminPool);
      const cell = await runCell({ tools: store.tools, recorder, scopeFraction, concurrency, qs, total: SEARCHES, timed: true, logCounts });
      const ioAfter = await tableIo(adminPool);
      const summary = summarizeCell(cell, scopeFraction, concurrency);
      summary.knowledgeTableBlocks = { read: ioAfter.read - ioBefore.read, hit: ioAfter.hit - ioBefore.hit };
      if (args['isolate-scope'] && scopeFraction !== 'none') {
        const last = [...cell.outcomes].reverse().find((o) => o.outcome.record.rankings.some((r) => r.text));
        const statement = last?.outcome.record.rankings.find((r) => r.text);
        summary.scopePredicate = await isolateScope(adminPool, statement);
      } else {
        summary.scopePredicate = {
          status: 'NOT MEASURED',
          reason:
            scopeFraction === 'none'
              ? 'unscoped cell: no scope predicate'
              : 'in situ the scope predicate is a conjunct of the ranking statement; pass --isolate-scope for the derived pass',
        };
      }
      if (args.samples) summary.records = cell.outcomes.map((o) => o.summary);
      cells.push(summary);
      console.error(
        `bench: scope ${summary.scope} × ${concurrency}: n=${summary.samples} p50 ${summary.totalMs.p50} ms p95 ${summary.totalMs.p95} ms` +
          ` · failed ${summary.failed} · backfill ${summary.backfillShare}`,
      );
    }
  }

  const result = {
    bench: 'knowledge-pgvector search_knowledge segments',
    runId: randomUUID(),
    at: new Date().toISOString(),
    machine: shape,
    parameters: {
      passages: PASSAGES,
      dims: DIMS,
      units: UNITS,
      scopes: SCOPES,
      concurrency: CONCURRENCY,
      searchesPerCell: SEARCHES,
      searchesPerQuestion: PER_QUESTION,
      topK: TOP_K,
      granularity: args['group-by'] ? 'record' : args.granularity,
      groupBy: args['group-by'] ?? null,
      cache: args.cache,
      warmupPerCell: WARMUP,
      poolMax: POOL_MAX,
      connectTimeoutMs: CONNECT_TIMEOUT_MS,
      embedder: { kind: args.embedder, model: embedder.model, dimensions: embedder.dimensions },
      queries: args.queries ? resolve(args.queries) : 'synthetic (200, six vocabulary words each)',
      caller: 'a non-system caller; ObjectQL + SqlDriver with no security plugin, so the re-check reads every row it asks for',
    },
    dataset: { name: DATASET, objectSchema: OBJECT_SCHEMA, knowledgeSchema: KNOWLEDGE_SCHEMA, reused, seedMs: round(seedMs), buildMs: round(buildMs), indexedRows: indexed ?? null },
    cacheNote:
      args.cache === 'cold'
        ? 'cold = a fresh store pool per cell and no untimed pass; the server buffer cache and the OS page cache are NOT flushed (a client cannot). knowledgeTableBlocks.read shows how cold each cell was.'
        : 'warm = an untimed pass of --warmup searches before each cell, on the same pool.',
    segmentNotes: {
      embed: 'measured: the adapter embedder seam (each embed call of the search)',
      vector: 'measured as `ranking`: the ranking statement execution; it also carries the keyword leg when the query has keyword terms (rankingStatements.withKeywordLeg) and the scope predicate',
      scopePredicate: 'NOT MEASURED in situ (one WHERE with the vector leg); per cell, scopePredicate is the derived out-of-situ pass when --isolate-scope is given',
      permissionRecheck: 'measured: the service dataEngine seam — permission_recheck (hits re-read as the caller) and visible_ids (readable ids before ranking)',
      poolWait: 'measured: the checkout of a pooled connection for each one-shot statement',
    },
    cells,
  };
  mkdirSync(dirname(OUT), { recursive: true });
  writeFileSync(OUT, `${JSON.stringify(result, null, 2)}\n`);
  console.log(table(cells));
  console.error(`bench: wrote ${OUT}`);

  await store.adapter.close().catch(() => undefined);
  await store.storePool.end().catch(() => undefined);
  await engine.destroy?.().catch?.(() => undefined);
  if (!args.keep) {
    await adminPool.query(`DROP SCHEMA IF EXISTS "${OBJECT_SCHEMA}" CASCADE`);
    await adminPool.query(`DROP SCHEMA IF EXISTS "${KNOWLEDGE_SCHEMA}" CASCADE`);
  }
  await adminPool.end();
}

function table(cells) {
  const head =
    '| scope | conc | n | ok | p50 ms | p95 ms | embed p50 | wait p50 | ranking p50 | recheck p50 | other sql p50 | unacc. p50 | hits p50 | backfill | embed fail | scope pred. p50 |';
  const rule = '|' + head.split('|').slice(1, -1).map(() => '---').join('|') + '|';
  const rows = cells.map((c) =>
    `| ${c.scope} | ${c.concurrency} | ${c.samples} | ${c.succeeded} | ${c.totalMs.p50} | ${c.totalMs.p95} | ${c.segmentsMs.embed.p50} | ` +
      `${c.segmentsMs.pool_wait.p50} | ${c.segmentsMs.ranking.p50} | ${c.segmentsMs.permission_recheck.p50} | ${c.segmentsMs.other_sql.p50} | ` +
      `${c.unaccountedMs.p50} | ${c.hits.p50} | ${c.backfillShare} | ${c.embedFailures} | ` +
      `${c.scopePredicate.status === 'DERIVED' ? `${c.scopePredicate.scopePredicateMsP50} (derived)` : c.scopePredicate.status} |`,
  );
  return [head, rule, ...rows].join('\n');
}

main().catch((err) => {
  console.error(`bench: failed — ${err?.stack ?? err}`);
  process.exit(1);
});
