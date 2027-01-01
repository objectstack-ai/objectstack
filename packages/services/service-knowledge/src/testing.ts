// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The `IKnowledgeAdapter` contract test suite (ADR-0161 K8, rule 1) — written
 * once, run by every adapter package against its own factory:
 *
 * ```ts
 * import { runKnowledgeAdapterContract } from '@objectstack/service-knowledge/testing';
 *
 * runKnowledgeAdapterContract({
 *   name: 'knowledge-memory',
 *   makeAdapter: () => new KnowledgeMemoryAdapter(),
 *   implements: {
 *     listDocuments: true,
 *     chunks: true,
 *     organizationIds: true,
 *     indexStatus: true,
 *     builds: true,
 *     refusesOtherFingerprint: true,
 *     generations: true,
 *     scope: true,
 *     dropSource: true,
 *   },
 * });
 * ```
 *
 * TEST-ONLY. This module imports `vitest`, and the package publishes it as its
 * own `./testing` subpath, ESM only, never through the runtime entry (`.`).
 *
 * What it covers: `upsert` / `search` / `delete` on the adapter alone; the
 * optional `listDocuments` (page boundaries at 0, one page and one page + 1;
 * `docHash` returned as stored); and, through a real `KnowledgeService` over a
 * small data-engine double, the skip of unchanged documents and the purge of
 * documents the source no longer has; the chunk channel (ADR-0161 K8,
 * item 5) — an adapter that declares `capabilities.chunks` receives the
 * service's passages and indexes them as given, one that does not keeps
 * receiving whole documents, and a `whole` document over the embedder's
 * budget is removed and reported, never truncated; and the organization filter
 * (ADR-0161 K8, item 9) — on the adapter alone, and through a real
 * `KnowledgeService` under the `isolated` and `single` postures; and
 * the index fingerprint (ADR-0161 K7; K8, item 8) — every call through the
 * service carries it, a complete reindex is one `beginBuild` /
 * `completeBuild` pair and a partial one is neither, `indexStatus` answers
 * what the last complete build recorded, a write or a search under another
 * fingerprint is refused `KNOWLEDGE_REBUILD_REQUIRED` and never served from the
 * other generation, and — for an adapter that builds generations — a build
 * under a new fingerprint switches to it at its end; and
 * what a hit carries back (ADR-0161 K8, items 3 and 14) — an adapter that
 * stores `docHash` returns it on each hit as stored, which the service's
 * record-level freshness check compares (pinned through a real
 * `KnowledgeService`), and an adapter that takes chunks returns each
 * passage's `headingPath`; and `dropSource` (ADR-0161 K8, item 4) — on the
 * adapter alone, every document of every generation and what it recorded
 * about the index are gone and another source's are untouched, and through a
 * real `KnowledgeService`, removing a metadata item's source drops its index
 * or, for an adapter without the member, says once that it was kept.
 *
 * Every optional member is DECLARED by the caller in `implements`, and the
 * suite asserts the declaration against the adapter: a member an adapter lacks
 * runs the case that pins the service's behaviour without it, never nothing.
 * `organizationIds` and `scope` are search options, not methods, so their
 * declarations are asserted by behaviour: the cases they turn on fail for an
 * adapter that ignores the option.
 *
 * The record scope (ADR-0161 K8, item 17) is covered on the adapter alone,
 * for each term kind — filtered before ranking, so `topK` is filled from
 * in-scope documents; an empty list ranks nothing; without the member every
 * document is ranked — and through a real `KnowledgeService`, by the record a
 * source indexes and by a parent object reached through a listed lookup, and
 * over the adapter with the member stripped from its search: no out-of-scope
 * hit is answered, and the service logs once.
 *
 * An adapter that declares `keywordLeg` is asked an unspaced Chinese question
 * whose figure and exception words one passage holds, among passages that
 * hold the question's characters one by one and none of its words: the
 * passage is ranked.
 *
 * The question's keyword terms (ADR-0161, the dated note of 2026-12-05 under
 * K8), on the same fixture under `keyword`: an adapter that declares
 * `keywordLeg`, handed no `keywordTerms`, answers what it answers when handed
 * the cut of `keywordTerms` of `@objectstack/core`; handed terms, it matches
 * them and does not cut the question itself, so a term no passage's own words
 * reach is answered and a question whose own words rank a passage, handed
 * terms no passage holds, answers nothing; handed `[]`, it answers nothing.
 * An adapter that does not declare it answers the same with or without the
 * member.
 *
 * An adapter that declares `retrieval` reports its modes and default
 * (`capabilities.retrieval`), and the same fixture is searched under each
 * mode it lists: `vector` leaves that passage out, `keyword` answers it
 * alone, and the default handed explicitly answers what no mode answers.
 * Through a real `KnowledgeService`, every adapter is handed the mode a
 * source declares, or its own default, or nothing when it reports no modes;
 * a declared mode it does not list is refused at registration and at every
 * search, and the source still indexes.
 *
 * An adapter that declares `embedQuery` (ADR-0161, the dated note of
 * 2026-12-01 under K8), handed as `queryVector` a function that answers its
 * own `embedQuery` for the query, answers what it answers without the member
 * and makes no embedding call of its own, counted by a spy on the instance's
 * `embedQuery`; handed one that answers a vector of another width, its
 * search rejects.
 *
 * `countKeywordMatches` (ADR-0161, the second dated note of 2026-12-05 under
 * K8) is `testing-keyword-counts.ts`'s case, run from here.
 */

import { describe, expect, it, vi } from 'vitest';
import { keywordTerms } from '@objectstack/core';
import type {
  IDataEngine,
  IKnowledgeAdapter,
  AdapterContext,
  AdapterIndexExpectation,
  AdapterScopeTerm,
  AdapterSearchOptions,
} from '@objectstack/spec/contracts';
import type { KnowledgeDocument, KnowledgeRetrievalMode, KnowledgeSource, ObjectKnowledgeSource } from '@objectstack/spec/ai';
import { KNOWLEDGE_RETRIEVAL_MODES } from '@objectstack/spec/ai';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import type { TenancyPosture } from '@objectstack/spec/security';
import { KnowledgeService, type KnowledgeLogger } from './knowledge-service.js';
import { resolveSplit, splitDocument } from './split/index.js';
import { keywordCountCases } from './testing-keyword-counts.js';

/** Input of {@link runKnowledgeAdapterContract}. */
export interface KnowledgeAdapterContractOptions {
  /** Names the suite in the test report. */
  name: string;
  /**
   * A FRESH, empty adapter per call: every case makes its own, so no case
   * reads what another wrote. A store-backed adapter gives each call its own
   * store (or its own namespace in one).
   */
  makeAdapter: () => IKnowledgeAdapter | Promise<IKnowledgeAdapter>;
  /** The optional members this adapter implements; checked against the adapter. */
  implements: {
    listDocuments: boolean;
    /** `capabilities.chunks === true`: the adapter takes the service's passages. */
    chunks: boolean;
    /**
     * The adapter's search honours `AdapterSearchOptions.organizationIds`
     * (ADR-0161 K8, item 9): it ranks only the documents of the organizations
     * it is handed, filtering before it ranks.
     */
    organizationIds: boolean;
    /** `indexStatus` (ADR-0161 K8, item 8 b). */
    indexStatus: boolean;
    /** `beginBuild` and `completeBuild`, which come as a pair (ADR-0161 K8, item 8 c). */
    builds: boolean;
    /**
     * A write or a search carrying an `index` fingerprint other than the active
     * generation's is refused with the ADR-0112 code `KNOWLEDGE_REBUILD_REQUIRED`
     * (ADR-0161 K7, rules 4 and 5). Asserted by behaviour.
     */
    refusesOtherFingerprint: boolean;
    /**
     * `beginBuild` under a new fingerprint opens a generation beside the active
     * one, and `completeBuild` switches to it (ADR-0161 K7, rules 1 to 3).
     * Asserted by behaviour; needs `builds` and `refusesOtherFingerprint`.
     */
    generations: boolean;
    /**
     * The adapter's search honours `AdapterSearchOptions.scope` (ADR-0161 K8,
     * item 17): it ranks only the documents some term holds for, filtering
     * before it ranks, and returns each document's `metadata` on its hits.
     */
    scope: boolean;
    /**
     * `dropSource` (ADR-0161 K8, item 4): the adapter removes everything it
     * holds for a source — every document of every generation, and what it
     * recorded about the index.
     */
    dropSource: boolean;
    /**
     * The adapter's search has a keyword leg beside its vector leg, and that
     * leg cuts a run of Han, kana or Hangul in the query into pieces, so a
     * question written without spaces ranks the passage that holds some of its
     * words, which the vector leg alone ranks below `topK`. Asserted by
     * behaviour. With it the adapter reads `AdapterSearchOptions.keywordTerms`
     * (ADR-0161, the dated note of 2026-12-05 under K8), asserted under
     * `retrieval: { mode: 'keyword' }`, so the adapter also declares
     * `retrieval` and lists that mode. Absent: `false`.
     */
    keywordLeg?: boolean;
    /**
     * `capabilities.retrieval` (ADR-0161, the dated note of 2026-11-30 under K8):
     * the adapter reports the modes it runs and its default, and its search
     * honours `AdapterSearchOptions.retrieval`. The report is checked against
     * the three modes, and each listed mode is asserted by behaviour: `vector`
     * leaves out the passage only the keyword leg ranks, `keyword` ranks by
     * the query's words alone, `hybrid` answers what the default answers when
     * it is the default. The `keyword` case needs `keywordLeg`; the `vector`
     * case holds for a store with no keyword leg too, so a vector-only store
     * (`modes: ['vector']`) attests.
     * Absent: `false`.
     */
    retrieval?: boolean;
    /**
     * `embedQuery` (ADR-0161, the dated note of 2026-12-01 under K8): the
     * adapter embeds a question as its `search` does, and its `search` takes
     * the question's vector from `AdapterSearchOptions.queryVector` when handed
     * one. Asserted by behaviour, on the adapter alone: handed a function that
     * answers its own `embedQuery` for the query, a search answers what it
     * answers without the member and makes no embedding call of its own;
     * handed one that answers a vector of another width, it rejects. The
     * suite counts embedding calls by a spy on the instance's `embedQuery`, so
     * it reads an adapter whose `search` embeds the query through that method,
     * as `knowledge-turso` and `knowledge-pgvector` do; the case's control
     * fails for one that embeds by another path. Absent: `false`.
     */
    embedQuery?: boolean;
    /**
     * `countKeywordMatches` (ADR-0161, the second dated note of 2026-12-05
     * under K8): each term counted as the adapter's own keyword leg matches it.
     * Needs `keywordLeg` and `retrieval`. Absent: `false`, and the service's
     * term preview is pinned to answer the terms uncounted.
     */
    keywordCounts?: boolean;
  };
}

/** The ADR-0112 code of a write or a search refused under another fingerprint (ADR-0161 K7, rules 4 and 5). */
const REBUILD_REQUIRED = 'KNOWLEDGE_REBUILD_REQUIRED';

/** Two fixed fingerprints for the adapter-alone cases; opaque to the adapter. */
const FP_OLD = { fingerprint: 'fp-contract:old', recipeHash: 'rh-contract:1' };
const FP_NEW = { fingerprint: 'fp-contract:new', recipeHash: 'rh-contract:1' };

/** Every case's source id starts with this, so a shared store can be told apart. */
const SOURCE_PREFIX = 'contract_';

function objectSource(id: string, extra: Partial<ObjectKnowledgeSource> = {}): KnowledgeSource {
  return {
    name: `${SOURCE_PREFIX}${id}`,
    label: id,
    adapter: 'under_test',
    source: { kind: 'object', object: 'article', content: ['body'], metadataFields: ['status'], ...extra },
  } as KnowledgeSource;
}

function ctxOf(source: KnowledgeSource, index?: AdapterIndexExpectation): AdapterContext {
  return index === undefined ? { source, reason: 'manual' } : { source, reason: 'manual', index };
}

/** Asserts `promise` rejects with an ADR-0112 coded refusal: `code` and `status`, never a bare throw. */
async function expectRebuildRefusal(promise: Promise<unknown>): Promise<void> {
  const err = await promise.then(
    () => { throw new Error('expected a KNOWLEDGE_REBUILD_REQUIRED refusal, got an answer'); },
    (e: unknown) => e,
  );
  expect(err).toMatchObject({ code: REBUILD_REQUIRED, status: 409 });
}

/**
 * A document as the service hands it to this adapter: with one passage (the
 * whole text, as split `whole` gives it) when the adapter takes chunks.
 */
function docFor(withChunks: boolean) {
  return (
    source: KnowledgeSource,
    n: string,
    content: string,
    docHash?: string,
    organizationId?: string,
  ): KnowledgeDocument => {
    const id = `${source.name}:${n}`;
    return {
      id,
      sourceId: source.name,
      sourceRecordId: n,
      content,
      title: `Title ${n}`,
      metadata: { status: 'published' },
      ...(docHash === undefined ? {} : { docHash }),
      ...(organizationId === undefined ? {} : { organizationId }),
      ...(withChunks ? { chunks: [{ id: `${id}#0`, documentId: id, index: 0, content }] } : {}),
    };
  };
}

/** Every page of `listDocuments`, asserting each page's bound; refuses a listing that does not end. */
async function listAll(
  adapter: IKnowledgeAdapter,
  source: KnowledgeSource,
  limit: number,
): Promise<{ pages: number; entries: Array<{ documentId: string; docHash?: string }> }> {
  const entries: Array<{ documentId: string; docHash?: string }> = [];
  let cursor: string | undefined;
  for (let pages = 1; pages <= 1000; pages++) {
    const page = await adapter.listDocuments!(ctxOf(source), cursor === undefined ? { limit } : { cursor, limit });
    expect(Array.isArray(page.documents)).toBe(true);
    expect(page.documents.length).toBeLessThanOrEqual(limit);
    entries.push(...page.documents);
    if (page.nextCursor === undefined) return { pages, entries };
    expect(page.nextCursor).not.toBe(cursor);
    cursor = page.nextCursor;
  }
  throw new Error('listDocuments never answered a page without nextCursor (1000 pages)');
}

type Row = Record<string, unknown>;

/**
 * A data-engine double serving `find` / `count` the way the knowledge service
 * calls them (the paged walk, the membership re-read and the search's
 * permission re-read), over rows the case mutates directly. It refuses — by a
 * throw — any `where` shape it does not implement, so a service change it
 * cannot answer turns the suite red rather than being answered wrongly.
 *
 * The permission re-read (`where: { id: { $in } }`, the caller's context in
 * the query) answers the rows `wall` admits for that context; without a
 * `wall`, every row. So does the read of the records a caller may read
 * (`fields: ['id']`, the source's `where` and a `limit`, the caller's context in
 * the query), ids only. The record-level search's freshness check passes its
 * system context in the trailing options, never in the query, so it is
 * answered as any other read: the rows its `where` (`id: { $in }`, alone or
 * under `$and`) matches, whole.
 */
function rowsEngine(rows: Row[], wall?: (row: Row, context: ExecutionContext) => boolean): IDataEngine {
  const matches = (row: Row, where: Record<string, unknown> | undefined): boolean => {
    if (!where) return true;
    for (const [key, value] of Object.entries(where)) {
      if (key === '$and') {
        if (!Array.isArray(value)) throw new Error('engine double: $and takes an array');
        if (!value.every((c) => matches(row, c as Record<string, unknown>))) return false;
        continue;
      }
      if (key.startsWith('$')) throw new Error(`engine double: operator ${key} is not implemented`);
      if (value !== null && typeof value === 'object') {
        const ops = Object.keys(value);
        if (key === 'id' && ops.length === 1 && ops[0] === '$in' && Array.isArray((value as { $in: unknown }).$in)) {
          if (!(value as { $in: unknown[] }).$in.map(String).includes(String(row.id))) return false;
          continue;
        }
        if (key !== 'id' || ops.length !== 1 || ops[0] !== '$gt') {
          throw new Error(`engine double: condition ${JSON.stringify(value)} on '${key}' is not implemented`);
        }
        if (!(String(row.id) > String((value as { $gt: unknown }).$gt))) return false;
        continue;
      }
      if (row[key] !== value) return false;
    }
    return true;
  };
  return {
    find: async (
      _object: string,
      query: { where?: Record<string, unknown>; limit?: number; context?: ExecutionContext },
    ) => {
      const inIds = (query?.where?.id as { $in?: unknown } | undefined)?.$in;
      if (query?.context !== undefined && Array.isArray(inIds) && Object.keys(query.where ?? {}).length === 1) {
        const ctx = query.context;
        return rows
          .filter((r) => inIds.includes(r.id) && (wall === undefined || wall(r, ctx)))
          .map((r) => ({ id: r.id }));
      }
      const pinsIds = JSON.stringify(query?.where ?? {}).includes('"$in"');
      if (!pinsIds && (typeof query?.limit !== 'number' || !(query.limit > 0))) {
        throw new Error('engine double: an unbounded find');
      }
      const caller = query?.context;
      if (caller !== undefined) {
        return rows
          .filter((r) => matches(r, query.where) && (wall === undefined || wall(r, caller)))
          .sort((a, b) => (String(a.id) < String(b.id) ? -1 : String(a.id) > String(b.id) ? 1 : 0))
          .slice(0, typeof query.limit === 'number' ? query.limit : undefined)
          .map((r) => ({ id: r.id }));
      }
      return rows
        .filter((r) => matches(r, query.where))
        .sort((a, b) => (String(a.id) < String(b.id) ? -1 : String(a.id) > String(b.id) ? 1 : 0))
        .slice(0, typeof query.limit === 'number' ? query.limit : undefined)
        .map((r) => ({ ...r }));
    },
    count: async (_object: string, query: { where?: Record<string, unknown> }) =>
      rows.filter((r) => matches(r, query?.where)).length,
  } as unknown as IDataEngine;
}

/** What {@link serviceOver} composes beside the adapter and the rows. */
interface ServiceSetup {
  /** The deployment's tenancy posture, read at each call; absent → no `tenancy` service. */
  posture?: () => TenancyPosture | undefined;
  /** The permission re-read's wall ({@link rowsEngine}). */
  wall?: (row: Row, context: ExecutionContext) => boolean;
  /**
   * Stands in for the limit the adapter's embedder would report
   * (`embedding.maxInputTokens`); omitted, the adapter's own report is used.
   */
  maxInputTokens?: number;
  /** Registered object definitions the engine double answers from `getSchema`, by object name; absent → none. */
  schemas?: Record<string, unknown>;
  /** Strips `scope` from every search the service hands the adapter: an adapter that ignores the member. */
  stripScope?: boolean;
  /** The service's logger; absent → none. */
  logger?: KnowledgeLogger;
}

/**
 * A `KnowledgeService` over `adapter` and `rows`, with the adapter's `upsert`
 * counted and its documents kept, and the options of every `search` it is
 * handed recorded.
 */
async function serviceOver(
  make: () => IKnowledgeAdapter | Promise<IKnowledgeAdapter>,
  rows: Row[],
  source: KnowledgeSource,
  setup: ServiceSetup = {},
) {
  const adapter: IKnowledgeAdapter = await make();
  const upserted: string[][] = [];
  const received: KnowledgeDocument[] = [];
  const searched: AdapterSearchOptions[] = [];
  /** Every context a write, delete or listing was handed, in order. */
  const contexts: AdapterContext[] = [];
  /** `begin` / `complete`, in the order the service called them. */
  const builds: Array<'begin' | 'complete'> = [];
  // Delegation, not a prototype proxy: an adapter with `#private` fields only
  // answers when its methods are called on the adapter itself. The
  // descriptors are read through on every access, as the service reads them.
  const counting: IKnowledgeAdapter = {
    id: adapter.id,
    get capabilities() {
      return adapter.capabilities;
    },
    get embedding() {
      return setup.maxInputTokens === undefined ? adapter.embedding : { maxInputTokens: setup.maxInputTokens };
    },
    upsert: async (docs, ctx) => {
      upserted.push(docs.map((d) => d.id));
      received.push(...docs);
      contexts.push(ctx);
      return adapter.upsert(docs, ctx);
    },
    search: (query, searchOpts) => {
      searched.push(searchOpts);
      if (setup.stripScope === true) {
        const { scope: _ignored, ...rest } = searchOpts;
        return adapter.search(query, rest);
      }
      return adapter.search(query, searchOpts);
    },
    delete: (ids, ctx) => {
      contexts.push(ctx);
      return adapter.delete(ids, ctx);
    },
    ...(typeof adapter.listDocuments === 'function'
      ? {
        listDocuments: (ctx: AdapterContext, listOpts: { cursor?: string; limit: number }) => {
          contexts.push(ctx);
          return adapter.listDocuments!(ctx, listOpts);
        },
      }
      : {}),
    ...(typeof adapter.indexStatus === 'function'
      ? { indexStatus: (ctx: AdapterContext) => adapter.indexStatus!(ctx) }
      : {}),
    ...(typeof adapter.beginBuild === 'function'
      ? {
        beginBuild: (ctx: AdapterContext) => {
          builds.push('begin');
          contexts.push(ctx);
          return adapter.beginBuild!(ctx);
        },
      }
      : {}),
    ...(typeof adapter.completeBuild === 'function'
      ? {
        completeBuild: (ctx: AdapterContext) => {
          builds.push('complete');
          contexts.push(ctx);
          return adapter.completeBuild!(ctx);
        },
      }
      : {}),
    ...(typeof adapter.dropSource === 'function'
      ? { dropSource: (ctx: AdapterContext) => adapter.dropSource!(ctx) }
      : {}),
  };
  const posture = setup.posture;
  const engine = rowsEngine(rows, setup.wall);
  const schemas = setup.schemas;
  const svc = new KnowledgeService({
    dataEngine: schemas === undefined ? engine : Object.assign(engine, { getSchema: (name: string) => schemas[name] }),
    ...(posture === undefined ? {} : { resolveTenancyPosture: async () => posture() }),
    ...(setup.logger === undefined ? {} : { logger: setup.logger }),
  });
  svc.registerAdapter('under_test', counting);
  svc.registerSource(source);
  return { adapter, svc, upserted, received, searched, contexts, builds };
}

/** The last element of `list`, or `undefined` when it is empty. */
function lastOf<T>(list: readonly T[]): T | undefined {
  return list.length === 0 ? undefined : list[list.length - 1];
}

/** Two organizations' rows in one source: `rb` (organization B) outranks `ra` (A) for {@link ORG_QUERY}. */
const orgRows = (): Row[] => [
  { id: 'ra', body: 'alpine meadow harbour', status: 'published', organization_id: 'org_a' },
  { id: 'rb', body: 'alpine meadow alpine meadow', status: 'published', organization_id: 'org_b' },
];
const ORG_QUERY = 'alpine meadow';

/** A person in organization A only, active there. */
const CALLER_A: ExecutionContext = {
  userId: 'u_a', tenantId: 'org_a', accessible_org_ids: ['org_a'], positions: [], permissions: [], systemPermissions: [], isSystem: false,
} as ExecutionContext;
/** A person in organizations A and C, active in C: a search of theirs reaches C alone. */
const CALLER_AC: ExecutionContext = {
  userId: 'u_ac', tenantId: 'org_c', accessible_org_ids: ['org_a', 'org_c'], positions: [], permissions: [], systemPermissions: [], isSystem: false,
} as ExecutionContext;
const SYSTEM: ExecutionContext = { positions: [], permissions: [], systemPermissions: [], isSystem: true } as ExecutionContext;

/**
 * The wall each posture puts on the permission re-read (ADR-0105 D1), as the
 * double's `wall`. The service never re-reads for the system identity, so the
 * wall is asked about persons only.
 */
function wallOf(posture: TenancyPosture): (row: Row, context: ExecutionContext) => boolean {
  if (posture === 'isolated') return (row, ctx) => row.organization_id === ctx.tenantId;
  return () => true;
}

/**
 * Twenty clauses of four policies (ADR-0161 K8, item 17): clause `cNN` belongs
 * to policy `p${NN % 4}` through the lookup `policy`. The clauses `c03` and
 * `c07` hold the query once in each of three paragraphs among other words;
 * every other clause is the query alone, so each of those outranks them.
 */
const clauseRows = (): Row[] =>
  Array.from({ length: 20 }, (_, i) => ({
    id: `c${String(i).padStart(2, '0')}`,
    body:
      i === 3 || i === 7
        ? 'Harbour crane north quay shift.\n\nHarbour crane south berth shift.\n\nHarbour crane night watch shift.'
        : 'Harbour crane.\n\nHarbour crane.\n\nHarbour crane.',
    status: 'published',
    policy: `p${i % 4}`,
  }));
const SCOPE_QUERY = 'harbour crane';
/** The clauses' registered definition: `policy` is a lookup to `policy`, the parent a scope may name. */
const CLAUSE_SCHEMA = {
  name: 'article',
  fields: {
    body: { type: 'textarea' },
    status: { type: 'text' },
    policy: { type: 'lookup', reference: 'policy' },
  },
};
/** An `article` source that lists the `policy` lookup and cuts each paragraph into its own passage. */
const clauseSource = (id: string): KnowledgeSource =>
  objectSource(id, {
    metadataFields: ['status', 'policy'],
    split: { strategy: 'recursive', maxChars: 40, minChars: 0 },
  } as Partial<ObjectKnowledgeSource>);

const rowsOf = (n: number): Row[] =>
  Array.from({ length: n }, (_, i) => ({ id: `r${i}`, body: `body number ${i} zebra${i}`, status: 'published' }));

/**
 * Register the contract suite for one adapter. Call it at the top level of a
 * test file.
 */
export function runKnowledgeAdapterContract(opts: KnowledgeAdapterContractOptions): void {
  const make = opts.makeAdapter;
  const doc = docFor(opts.implements.chunks);

  describe(`IKnowledgeAdapter contract — ${opts.name}`, () => {
    it('declares exactly the optional members it implements', async () => {
      const adapter: IKnowledgeAdapter = await make();
      expect(typeof adapter.id).toBe('string');
      expect(typeof adapter.listDocuments === 'function').toBe(opts.implements.listDocuments);
      expect(adapter.capabilities?.chunks === true).toBe(opts.implements.chunks);
      expect(typeof adapter.indexStatus === 'function').toBe(opts.implements.indexStatus);
      // The two ends of a build come together or not at all.
      expect(typeof adapter.beginBuild === 'function').toBe(opts.implements.builds);
      expect(typeof adapter.completeBuild === 'function').toBe(opts.implements.builds);
      expect(typeof adapter.dropSource === 'function').toBe(opts.implements.dropSource);
      expect(adapter.capabilities?.retrieval !== undefined).toBe(opts.implements.retrieval === true);
      expect(typeof adapter.embedQuery === 'function').toBe(opts.implements.embedQuery === true);
      expect(typeof adapter.countKeywordMatches === 'function').toBe(opts.implements.keywordCounts === true);
      if (opts.implements.generations) {
        expect(opts.implements.builds && opts.implements.refusesOtherFingerprint).toBe(true);
      }
    });

    describe('upsert / search / delete', () => {
      it('a search finds an upserted document, scoped to the searched source, best first', async () => {
        const adapter: IKnowledgeAdapter = await make();
        const a = objectSource('a');
        const b = objectSource('b');
        await adapter.upsert([doc(a, '1', 'alpine meadow flowers'), doc(a, '2', 'harbour cranes at night')], ctxOf(a));
        await adapter.upsert([doc(b, '1', 'alpine meadow flowers')], ctxOf(b));
        const hits = await adapter.search('alpine meadow', { source: a, topK: 5 });
        expect(hits.length).toBeGreaterThan(0);
        expect(hits[0].documentId).toBe(`${a.name}:1`);
        for (const hit of hits) expect(hit.sourceId).toBe(a.name);
        for (let i = 1; i < hits.length; i++) expect(hits[i - 1].score).toBeGreaterThanOrEqual(hits[i].score);
        expect((await adapter.search('alpine meadow', { source: a, topK: 1 })).length).toBeLessThanOrEqual(1);
      });

      it('an upsert of an existing id replaces the document', async () => {
        const adapter: IKnowledgeAdapter = await make();
        const a = objectSource('a');
        await adapter.upsert([doc(a, '1', 'volcanic basalt columns')], ctxOf(a));
        await adapter.upsert([doc(a, '1', 'glacier ice caves')], ctxOf(a));
        const stale = await adapter.search('volcanic basalt', { source: a, topK: 5 });
        expect(stale.filter((h) => h.documentId === `${a.name}:1`)).toEqual([]);
        const fresh = await adapter.search('glacier ice', { source: a, topK: 5 });
        expect(fresh.map((h) => h.documentId)).toContain(`${a.name}:1`);
      });

      it('a deleted document is not found; deleting an absent id is a no-op', async () => {
        const adapter: IKnowledgeAdapter = await make();
        const a = objectSource('a');
        await adapter.upsert([doc(a, '1', 'copper kettle'), doc(a, '2', 'copper wire')], ctxOf(a));
        await adapter.delete([`${a.name}:1`, `${a.name}:absent`], ctxOf(a));
        const hits = await adapter.search('copper', { source: a, topK: 5 });
        expect(hits.map((h) => h.documentId)).toEqual([`${a.name}:2`]);
      });
    });

    if (opts.implements.keywordLeg) {
      describe('the keyword leg', () => {
        it('an unspaced question ranks the passage holding its figure and words, which the vector leg alone ranks below topK', async () => {
          const adapter: IKnowledgeAdapter = await make();
          const a = objectSource('kw_unspaced');
          // The other passages hold the question's characters one by one, so a
          // bag-of-words embedder ranks them first, and none of its words.
          const spread = ['a', 'b', 'c', 'd', 'e'].map((n) =>
            doc(a, `spread_${n}`, `出 差 住 宿 费 超 标 部 门 经 理 审 批 情 况 ${n}`),
          );
          await adapter.upsert([...spread, doc(a, 'clause', '采购单笔金额2000元以下除外，其余一律公开招标')], ctxOf(a));
          const hits = await adapter.search('出差住宿费超标的话2000元以下除外的情况还要部门经理审批吗', { source: a, topK: 3 });
          expect(hits.map((h) => h.documentId)).toContain(`${a.name}:clause`);
        });

        it('keywordTerms (ADR-0161, the dated note of 2026-12-05 under K8): absent, it cuts as `@objectstack/core` does; handed, it matches them and does not cut; empty, it matches nothing', async () => {
          const adapter: IKnowledgeAdapter = await make();
          expect(adapter.capabilities?.retrieval?.modes, 'the case reads the keyword leg alone, under `keyword`').toContain('keyword');
          const a = objectSource('kw_terms');
          const spread = ['a', 'b', 'c', 'd', 'e'].map((n) =>
            doc(a, `spread_${n}`, `出 差 住 宿 费 超 标 部 门 经 理 审 批 情 况 ${n}`),
          );
          await adapter.upsert([...spread, doc(a, 'clause', '采购单笔金额2000元以下除外，其余一律公开招标')], ctxOf(a));
          const QUESTION = '出差住宿费超标的话2000元以下除外的情况还要部门经理审批吗';
          const keyword = { mode: 'keyword' } as const;
          const ids = (hits: Array<{ documentId: string }>) => hits.map((h) => h.documentId);

          // Absent: the adapter cuts the question with core's `keywordTerms`,
          // so handing that cut answers the same.
          const absent = await adapter.search(QUESTION, { source: a, topK: 3, retrieval: keyword });
          expect(ids(absent)).toEqual([`${a.name}:clause`]);
          expect(await adapter.search(QUESTION, { source: a, topK: 3, retrieval: keyword, keywordTerms: keywordTerms(QUESTION) }))
            .toEqual(absent);

          // Handed: the terms are matched. `zzqx` reaches no passage by its own
          // words, so the passage is answered by the handed term alone.
          expect(await adapter.search('zzqx', { source: a, topK: 3, retrieval: keyword })).toEqual([]);
          expect(ids(await adapter.search('zzqx', { source: a, topK: 3, retrieval: keyword, keywordTerms: ['公开招标'] })))
            .toEqual([`${a.name}:clause`]);
          // Handed, the question is not cut: its own words rank the passage
          // (above), and the handed term no passage holds ranks nothing.
          expect(await adapter.search(QUESTION, { source: a, topK: 3, retrieval: keyword, keywordTerms: ['zzqx'] })).toEqual([]);

          // Empty: the keyword leg has nothing to match.
          expect(await adapter.search(QUESTION, { source: a, topK: 3, retrieval: keyword, keywordTerms: [] })).toEqual([]);
        });
      });
    } else {
      describe('without a keyword leg', () => {
        it('keywordTerms (ADR-0161, the dated note of 2026-12-05 under K8): handed or not, a search answers the same', async () => {
          const adapter: IKnowledgeAdapter = await make();
          const a = objectSource('kw_terms_none');
          await adapter.upsert([doc(a, '1', 'alpine meadow flowers'), doc(a, '2', 'harbour cranes at night')], ctxOf(a));
          const without = await adapter.search('alpine meadow', { source: a, topK: 3 });
          expect(without.length).toBeGreaterThan(0);
          expect(await adapter.search('alpine meadow', { source: a, topK: 3, keywordTerms: ['harbour'] })).toEqual(without);
          expect(await adapter.search('alpine meadow', { source: a, topK: 3, keywordTerms: [] })).toEqual(without);
        });
      });
    }

    keywordCountCases({
      make, doc, objectSource, ctxOf,
      keywordCounts: opts.implements.keywordCounts === true,
      generations: opts.implements.generations === true,
      fingerprints: { old: FP_OLD, next: FP_NEW },
    });

    if (opts.implements.retrieval === true) {
      describe('retrieval modes (ADR-0161, the dated note of 2026-11-30 under K8)', () => {
        it('reports the modes it runs, each once and each one of the three, and a default it lists', async () => {
          const adapter: IKnowledgeAdapter = await make();
          const report = adapter.capabilities?.retrieval;
          expect(report).toBeDefined();
          if (report === undefined) return;
          expect(report.modes.length).toBeGreaterThan(0);
          expect(new Set(report.modes).size).toBe(report.modes.length);
          for (const mode of report.modes) expect(KNOWLEDGE_RETRIEVAL_MODES).toContain(mode);
          expect(report.modes).toContain(report.default);
        });

        /**
         * The keyword-leg fixture: five passages hold the question's
         * characters one by one (a bag-of-words embedder ranks them first by
         * vector) and none of its words; one passage holds its figure and
         * words, which the vector leg alone ranks below `topK`.
         */
        const QUESTION = '出差住宿费超标的话2000元以下除外的情况还要部门经理审批吗';
        async function seeded(): Promise<{ adapter: IKnowledgeAdapter; a: KnowledgeSource; listed: readonly string[]; byDefault: string }> {
          const adapter: IKnowledgeAdapter = await make();
          const a = objectSource('retrieval_modes');
          const spread = ['a', 'b', 'c', 'd', 'e'].map((n) =>
            doc(a, `spread_${n}`, `出 差 住 宿 费 超 标 部 门 经 理 审 批 情 况 ${n}`),
          );
          await adapter.upsert([...spread, doc(a, 'clause', '采购单笔金额2000元以下除外，其余一律公开招标')], ctxOf(a));
          const report = adapter.capabilities?.retrieval;
          return { adapter, a, listed: report?.modes ?? [], byDefault: report?.default ?? '' };
        }
        const nonIncreasing = (hits: Array<{ score: number }>) => {
          for (let i = 1; i < hits.length; i++) expect(hits[i - 1].score).toBeGreaterThanOrEqual(hits[i].score);
        };

        it('`vector` runs the vector leg alone: the passage only the keyword leg ranks is not answered', async () => {
          const { adapter, a, listed } = await seeded();
          if (!listed.includes('vector')) return;
          const hits = await adapter.search(QUESTION, { source: a, topK: 3, retrieval: { mode: 'vector' } });
          expect(hits.map((h) => h.documentId)).not.toContain(`${a.name}:clause`);
          nonIncreasing(hits);
          // The vector leg still runs: a passage's own text ranks that passage first.
          const own = await adapter.search('出 差 住 宿 费 超 标 部 门 经 理 审 批 情 况 c', { source: a, topK: 3, retrieval: { mode: 'vector' } });
          expect(own[0]?.documentId).toBe(`${a.name}:spread_c`);
          nonIncreasing(own);
        });

        it('`keyword` runs the keyword leg alone: only the passage holding the question\'s words is answered', async () => {
          const { adapter, a, listed } = await seeded();
          if (!listed.includes('keyword')) return;
          expect(opts.implements.keywordLeg, 'the keyword case reads the keyword-leg fixture').toBe(true);
          const hits = await adapter.search(QUESTION, { source: a, topK: 3, retrieval: { mode: 'keyword' } });
          expect(hits.map((h) => h.documentId)).toEqual([`${a.name}:clause`]);
          // A query with no word any passage holds answers nothing under keyword alone.
          expect(await adapter.search('zzqx', { source: a, topK: 3, retrieval: { mode: 'keyword' } })).toEqual([]);
        });

        it('`hybrid` ranks both legs; as the default it answers exactly what a search without the member answers', async () => {
          const { adapter, a, listed, byDefault } = await seeded();
          if (!listed.includes('hybrid')) return;
          const hybrid = await adapter.search(QUESTION, { source: a, topK: 3, retrieval: { mode: 'hybrid' } });
          nonIncreasing(hybrid);
          if (opts.implements.keywordLeg) expect(hybrid.map((h) => h.documentId)).toContain(`${a.name}:clause`);
          if (byDefault === 'hybrid') {
            expect(hybrid).toEqual(await adapter.search(QUESTION, { source: a, topK: 3 }));
          }
        });

        it('the default mode, handed explicitly, answers exactly what a search without the member answers', async () => {
          const { adapter, a, byDefault } = await seeded();
          const explicit = await adapter.search(QUESTION, { source: a, topK: 3, retrieval: { mode: byDefault as 'vector' } });
          expect(explicit).toEqual(await adapter.search(QUESTION, { source: a, topK: 3 }));
        });
      });
    }

    if (opts.implements.embedQuery === true) {
      describe('embedQuery and queryVector (ADR-0161, the dated note of 2026-12-01 under K8)', () => {
        it('handed a function answering its own embedQuery, a search answers as without it and makes no embedding call; another width rejects', async () => {
          const adapter: IKnowledgeAdapter = await make();
          const a = objectSource('query_vector');
          await adapter.upsert(
            [doc(a, '1', 'alpine meadow flowers'), doc(a, '2', 'harbour cranes at night'), doc(a, '3', 'alpine glacier ice')],
            ctxOf(a),
          );
          const QUERY = 'alpine meadow';
          // The count: a spy on this instance's `embedQuery`.
          const embedQuery = vi.spyOn(adapter as Required<Pick<IKnowledgeAdapter, 'embedQuery'>>, 'embedQuery');
          const without = await adapter.search(QUERY, { source: a, topK: 3 });
          // The control: without the member the search embeds the question
          // itself, and the spy sees that call.
          expect(embedQuery).toHaveBeenCalledTimes(1);
          expect(without.length).toBeGreaterThan(0);
          const vector: readonly number[] = await adapter.embedQuery!(QUERY);
          embedQuery.mockClear();

          let asked = 0;
          const handed = await adapter.search(QUERY, {
            source: a,
            topK: 3,
            queryVector: async () => {
              asked += 1;
              return vector;
            },
          });
          expect(handed).toEqual(without);
          expect(asked).toBeGreaterThan(0);
          expect(embedQuery).not.toHaveBeenCalled();

          const wider = [...vector, 0];
          await expect(adapter.search(QUERY, { source: a, topK: 3, queryVector: async () => wider })).rejects.toBeDefined();
          const narrower = vector.slice(1);
          await expect(adapter.search(QUERY, { source: a, topK: 3, queryVector: async () => narrower })).rejects.toBeDefined();
          expect(embedQuery).not.toHaveBeenCalled();
          embedQuery.mockRestore();
        });
      });
    }

    if (opts.implements.organizationIds) {
      describe('organizationIds (ADR-0161 K8, item 9)', () => {
        /** B's document outranks A's; a third document carries no organization. */
        async function seeded(): Promise<{ adapter: IKnowledgeAdapter; a: KnowledgeSource }> {
          const adapter: IKnowledgeAdapter = await make();
          const a = objectSource('org');
          await adapter.upsert(
            [
              doc(a, 'a1', 'alpine meadow harbour', undefined, 'org_a'),
              doc(a, 'b1', 'alpine meadow alpine meadow', undefined, 'org_b'),
              doc(a, 'n1', 'alpine meadow', undefined),
            ],
            ctxOf(a),
          );
          return { adapter, a };
        }

        it("ranks only the documents of the organizations it is handed, filtering before it ranks", async () => {
          const { adapter, a } = await seeded();
          // topK 1: a filter applied after ranking would keep B's better hit and drop it, answering nothing.
          const top = await adapter.search(ORG_QUERY, { source: a, topK: 1, organizationIds: ['org_a'] });
          expect(top.map((h) => h.documentId)).toEqual([`${a.name}:a1`]);
          const all = await adapter.search(ORG_QUERY, { source: a, topK: 5, organizationIds: ['org_a'] });
          expect(all.map((h) => h.documentId)).toEqual([`${a.name}:a1`]);
        });

        it('ranks the documents of every organization in the set, and none stored without one', async () => {
          const { adapter, a } = await seeded();
          const hits = await adapter.search(ORG_QUERY, { source: a, topK: 5, organizationIds: ['org_a', 'org_b'] });
          expect(hits.map((h) => h.documentId).sort()).toEqual([`${a.name}:a1`, `${a.name}:b1`]);
        });

        it('an empty set ranks nothing — it is never read as "no filter"', async () => {
          const { adapter, a } = await seeded();
          expect(await adapter.search(ORG_QUERY, { source: a, topK: 5, organizationIds: [] })).toEqual([]);
        });

        it('without the option every document is ranked, as before', async () => {
          const { adapter, a } = await seeded();
          const hits = await adapter.search(ORG_QUERY, { source: a, topK: 5 });
          expect(hits.map((h) => h.documentId).sort()).toEqual([`${a.name}:a1`, `${a.name}:b1`, `${a.name}:n1`]);
        });
      });
    }

    // objectstack#38692 phase 1a.
    describe('the retrieval mode through KnowledgeService.search', () => {
      const ROWS: Row[] = [{ id: 'r1', body: 'alpine meadow harbour', status: 'published' }];
      const withMode = (id: string, mode?: KnowledgeRetrievalMode): KnowledgeSource =>
        objectSource(id, mode === undefined ? {} : { retrieval: { mode } });

      it('no mode declared: the adapter is handed its own default, or nothing when it reports no modes', async () => {
        const source = withMode('mode_default');
        const h = await serviceOver(make, ROWS, source);
        await h.svc.reindexSource(source.name);
        await h.svc.search('alpine meadow', { topK: 1, executionContext: SYSTEM });
        const report = h.adapter.capabilities?.retrieval;
        expect(lastOf(h.searched)?.retrieval).toEqual(report === undefined ? undefined : { mode: report.default });
      });

      for (const mode of KNOWLEDGE_RETRIEVAL_MODES) {
        it(`'${mode}' declared: handed to the adapter when it lists it; when it does not, refused at registration in code and at every search, and a published item still indexes`, async () => {
          const source = withMode(`mode_${mode}`, mode);
          const probe: IKnowledgeAdapter = await make();
          const listed = probe.capabilities?.retrieval?.modes.includes(mode) === true;
          if (listed) {
            const h = await serviceOver(make, ROWS, source);
            await h.svc.reindexSource(source.name);
            await h.svc.search('alpine meadow', { topK: 1, executionContext: SYSTEM });
            expect(lastOf(h.searched)?.retrieval).toEqual({ mode });
            return;
          }
          // Its adapter already registered: registration refuses it.
          const refused = await serviceOver(make, ROWS, source).then(
            () => undefined,
            (err: unknown) => err,
          );
          expect(refused).toMatchObject({ code: 'VALIDATION_ERROR', status: 400 });
          // Registered before its store: it still indexes, and every search refuses it, never run another way.
          const svc = new KnowledgeService({ dataEngine: rowsEngine(ROWS) });
          svc.registerSource(source);
          const adapter: IKnowledgeAdapter = await make();
          const search = vi.spyOn(adapter, 'search');
          svc.registerAdapter('under_test', adapter);
          expect(await svc.reindexSource(source.name)).toMatchObject({ ok: true, indexed: 1 });
          expect(svc.reportUnsupportedRetrieval()).toEqual([source.name]);
          // The only source asked for is refused, so the search answers the refusal, naming it.
          const alone = await svc.search('alpine meadow', { topK: 1, executionContext: SYSTEM }).catch((e: unknown) => e);
          expect(alone).toMatchObject({ code: 'SERVICE_UNAVAILABLE', status: 503 });
          expect((alone as { refused?: unknown }).refused).toEqual([
            expect.objectContaining({ sourceId: source.name, code: 'SERVICE_UNAVAILABLE', status: 503 }),
          ]);
          expect(search).not.toHaveBeenCalled();

          // A published item, loaded after its store started (the loader's door): never refused
          // there, it is registered and indexes, and the boot's reading and every search refuse it.
          const published = new KnowledgeService({ dataEngine: rowsEngine(ROWS) });
          const store: IKnowledgeAdapter = await make();
          const storeSearch = vi.spyOn(store, 'search');
          published.registerAdapter('under_test', store);
          published.registerMetadataSource(source);
          expect(published.getSource(source.name)).toBeDefined();
          expect(await published.reindexSource(source.name)).toMatchObject({ ok: true, indexed: 1 });
          expect(published.reportUnsupportedRetrieval()).toEqual([source.name]);
          const refusedSearch = await published
            .search('alpine meadow', { topK: 1, executionContext: SYSTEM })
            .catch((e: unknown) => e);
          expect(refusedSearch).toMatchObject({ code: 'SERVICE_UNAVAILABLE', status: 503 });
          expect(storeSearch).not.toHaveBeenCalled();
        });
      }
    });

    describe('the organization filter through KnowledgeService.search', () => {
      it("isolated: a search from organization A never ranks or returns B's documents", async () => {
        const source = objectSource('org_isolated');
        const h = await serviceOver(make, orgRows(), source, { posture: () => 'isolated', wall: wallOf('isolated') });
        expect(await h.svc.reindexSource(source.name)).toMatchObject({ ok: true, indexed: 2 });
        const hits = await h.svc.search(ORG_QUERY, { topK: 1, executionContext: CALLER_A });
        // The service hands the adapter the caller's active organization.
        expect(lastOf(h.searched)?.organizationIds).toEqual(['org_a']);
        expect(hits.map((x) => x.documentId)).not.toContain(`${source.name}:rb`);
        if (opts.implements.organizationIds) {
          // Filtered before ranking: B's better document does not take A's place.
          expect(hits.map((x) => x.documentId)).toEqual([`${source.name}:ra`]);
        }
      });

      it('isolated: a member of A who is active in C is handed C alone', async () => {
        const source = objectSource('org_active');
        const h = await serviceOver(make, orgRows(), source, { posture: () => 'isolated', wall: wallOf('isolated') });
        await h.svc.reindexSource(source.name);
        expect(await h.svc.search(ORG_QUERY, { topK: 5, executionContext: CALLER_AC })).toEqual([]);
        expect(lastOf(h.searched)?.organizationIds).toEqual(['org_c']);
      });

      it('isolated: a caller with no active organization is handed an empty set, and gets nothing', async () => {
        const source = objectSource('org_none');
        const h = await serviceOver(make, orgRows(), source, { posture: () => 'isolated', wall: wallOf('isolated') });
        await h.svc.reindexSource(source.name);
        const nobody = { ...CALLER_A, tenantId: undefined, accessible_org_ids: [] } as ExecutionContext;
        expect(await h.svc.search(ORG_QUERY, { topK: 5, executionContext: nobody })).toEqual([]);
        expect(lastOf(h.searched)?.organizationIds).toEqual([]);
      });

      it('single posture and the system identity: no filter is handed, and the results are as before', async () => {
        const source = objectSource('org_single');
        const single = await serviceOver(make, orgRows(), source, { posture: () => 'single' });
        await single.svc.reindexSource(source.name);
        const hits = await single.svc.search(ORG_QUERY, { topK: 1, executionContext: CALLER_A });
        expect(lastOf(single.searched)).not.toHaveProperty('organizationIds');
        expect(hits.map((x) => x.documentId)).toEqual([`${source.name}:rb`]);

        const walled = await serviceOver(make, orgRows(), source, { posture: () => 'isolated', wall: wallOf('isolated') });
        await walled.svc.reindexSource(source.name);
        const asSystem = await walled.svc.search(ORG_QUERY, { topK: 1, executionContext: SYSTEM });
        expect(lastOf(walled.searched)).not.toHaveProperty('organizationIds');
        expect(asSystem.map((x) => x.documentId)).toEqual([`${source.name}:rb`]);
      });

      if (opts.implements.organizationIds) {
        it('a document indexed without its organization is not ranked behind a wall until a complete reindex writes it again', async () => {
          let posture: TenancyPosture = 'single';
          const source = objectSource('org_upgrade');
          const h = await serviceOver(make, orgRows(), source, { posture: () => posture, wall: wallOf('isolated') });
          await h.svc.reindexSource(source.name); // under `single`: no document carries an organization
          posture = 'isolated';
          expect(await h.svc.search(ORG_QUERY, { topK: 5, executionContext: CALLER_A })).toEqual([]);
          // The organization enters the hash, so the reindex writes both documents again rather than skipping them.
          expect(await h.svc.reindexSource(source.name)).toMatchObject({ ok: true, indexed: 2, skipped: 0 });
          const hits = await h.svc.search(ORG_QUERY, { topK: 5, executionContext: CALLER_A });
          expect(hits.map((x) => x.documentId)).toEqual([`${source.name}:ra`]);
        });
      }
    });

    if (opts.implements.scope) {
      describe('scope (ADR-0161 K8, item 17)', () => {
        /**
         * `c1` outranks every other document. `c2` belongs to policy `p1`, `c3`
         * to `p1` through a list, `c4` to the policy stored as the number 7,
         * and `c5` to none.
         */
        async function seeded(): Promise<{ adapter: IKnowledgeAdapter; a: KnowledgeSource }> {
          const adapter: IKnowledgeAdapter = await make();
          const a = objectSource('scope', { metadataFields: ['status', 'policy'] });
          const withPolicy = (n: string, content: string, policy?: unknown, organizationId?: string): KnowledgeDocument => ({
            ...doc(a, n, content, undefined, organizationId),
            metadata: policy === undefined ? { status: 'published' } : { status: 'published', policy },
          });
          await adapter.upsert(
            [
              withPolicy('c1', 'harbour crane harbour crane', 'p2'),
              withPolicy('c2', 'harbour crane north quay', 'p1'),
              withPolicy('c3', 'harbour crane south berth', ['p3', 'p1']),
              withPolicy('c4', 'harbour crane night watch', 7),
              withPolicy('c5', 'harbour crane east dock'),
            ],
            ctxOf(a),
          );
          return { adapter, a };
        }
        const search = (adapter: IKnowledgeAdapter, a: KnowledgeSource, topK: number, scope?: AdapterScopeTerm[]) =>
          adapter.search(SCOPE_QUERY, { source: a, topK, ...(scope === undefined ? {} : { scope }) });
        const records = (hits: Array<{ sourceRecordId?: string }>): string[] =>
          hits.map((h) => String(h.sourceRecordId)).sort();

        it('a record term: ranks only those records, filtering before it ranks', async () => {
          const { adapter, a } = await seeded();
          // topK 1: a filter applied after ranking would keep c1's better hit and drop it, answering nothing.
          expect(records(await search(adapter, a, 1, [{ kind: 'record', ids: ['c2'] }]))).toEqual(['c2']);
          expect(records(await search(adapter, a, 5, [{ kind: 'record', ids: ['c2', 'c4'] }]))).toEqual(['c2', 'c4']);
        });

        it("a metadata term: ranks only the documents whose field holds an id — a list when any element does — and returns each one's metadata", async () => {
          const { adapter, a } = await seeded();
          const term: AdapterScopeTerm = { kind: 'metadata', field: 'policy', ids: ['p1'] };
          const hits = await search(adapter, a, 5, [term]);
          expect(records(hits)).toEqual(['c2', 'c3']);
          // The service checks every hit on its metadata, so the hit carries the document's.
          for (const hit of hits) expect(hit.metadata?.policy).toEqual(hit.sourceRecordId === 'c2' ? 'p1' : ['p3', 'p1']);
          const top = await search(adapter, a, 1, [term]);
          expect(top).toHaveLength(1);
          expect(['c2', 'c3']).toContain(top[0].sourceRecordId);
          // A document that carries no value for the field is in no metadata scope.
          const any = await search(adapter, a, 5, [{ kind: 'metadata', field: 'policy', ids: ['p1', 'p2', 'p3', '7'] }]);
          expect(records(any)).toEqual(['c1', 'c2', 'c3', 'c4']);
        });

        it('compares as strings: a value stored as the number 7 matches the id "7"', async () => {
          const { adapter, a } = await seeded();
          expect(records(await search(adapter, a, 5, [{ kind: 'metadata', field: 'policy', ids: ['7'] }]))).toEqual(['c4']);
        });

        it('several terms are a union: a document is in scope when any one holds', async () => {
          const { adapter, a } = await seeded();
          const hits = await search(adapter, a, 5, [
            { kind: 'record', ids: ['c1'] },
            { kind: 'metadata', field: 'policy', ids: ['p1'] },
          ]);
          expect(records(hits)).toEqual(['c1', 'c2', 'c3']);
        });

        it('an empty list ranks nothing, and so does a term with no ids — never read as "no filter"', async () => {
          const { adapter, a } = await seeded();
          expect(await search(adapter, a, 5, [])).toEqual([]);
          expect(await search(adapter, a, 5, [{ kind: 'record', ids: [] }])).toEqual([]);
          expect(await search(adapter, a, 5, [{ kind: 'metadata', field: 'policy', ids: [] }])).toEqual([]);
        });

        it('without the member every document is ranked, as before', async () => {
          const { adapter, a } = await seeded();
          expect(records(await search(adapter, a, 5))).toEqual(['c1', 'c2', 'c3', 'c4', 'c5']);
        });

        if (opts.implements.organizationIds) {
          it('organizationIds and scope both apply: a document is ranked only when it passes each', async () => {
            const { adapter, a } = await seeded();
            await adapter.upsert(
              [{ ...doc(a, 'c6', 'harbour crane west pier', undefined, 'org_a'), metadata: { status: 'published', policy: 'p1' } }],
              ctxOf(a),
            );
            const hits = await adapter.search(SCOPE_QUERY, {
              source: a,
              topK: 5,
              organizationIds: ['org_a'],
              scope: [{ kind: 'metadata', field: 'policy', ids: ['p1'] }],
            });
            expect(records(hits)).toEqual(['c6']);
          });
        }
      });
    }

    describe('the record scope through KnowledgeService.search (ADR-0161 K8, item 17)', () => {
      /** A person reading every row, under no tenancy posture: no organization filter. */
      const READER = CALLER_A;
      // The system identity gets one round of `topK` (no refill after the
      // permission filter), so a full page there is the adapter's filter
      // before ranking, not the refill's reach.

      it('an own-object scope: every hit is one of the scoped records, and topK is filled from their passages', async () => {
        const source = clauseSource('scope_record');
        const h = await serviceOver(make, clauseRows(), source, { schemas: { article: CLAUSE_SCHEMA } });
        expect(await h.svc.reindexSource(source.name)).toMatchObject({ ok: true, indexed: 20 });
        const scoped = new Set(['c03', 'c07']);
        const hits = await h.svc.search(SCOPE_QUERY, {
          topK: 5,
          scope: [{ object: 'article', ids: ['c03', 'c07'] }],
          executionContext: SYSTEM,
        });
        expect(lastOf(h.searched)?.scope).toEqual([{ kind: 'record', ids: ['c03', 'c07'] }]);
        for (const hit of hits) expect(scoped.has(String(hit.sourceRecordId))).toBe(true);
        if (opts.implements.scope) {
          // Filtered before ranking: the eighteen better clauses take no place.
          const passages = h.received
            .filter((d) => scoped.has(String(d.sourceRecordId)))
            .reduce((n, d) => n + (d.chunks?.length ?? 1), 0);
          expect(hits).toHaveLength(Math.min(5, passages));
        }
      });

      it('a caller who may read only the two clauses every other outranks is answered from them, past the refill cap', async () => {
        const source = clauseSource('scope_readable');
        const readable = new Set(['c03', 'c07']);
        const h = await serviceOver(make, clauseRows(), source, {
          schemas: { article: CLAUSE_SCHEMA },
          wall: (row) => readable.has(String(row.id)),
        });
        await h.svc.reindexSource(source.name);
        // topK 1: the refill reaches 20 passages, and the eighteen better clauses hold more than that.
        const hits = await h.svc.search(SCOPE_QUERY, { topK: 1, executionContext: READER });
        expect(h.searched[0]?.scope).toEqual([{ kind: 'record', ids: ['c03', 'c07'] }]);
        for (const hit of hits) expect(readable.has(String(hit.sourceRecordId))).toBe(true);
        if (opts.implements.scope) expect(hits).toHaveLength(1);
        // A caller scope of one of them stays that one.
        const one = await h.svc.search(SCOPE_QUERY, { topK: 5, scope: [{ object: 'article', ids: ['c07'] }], executionContext: READER });
        expect(lastOf(h.searched)?.scope).toEqual([{ kind: 'record', ids: ['c07'] }]);
        for (const hit of one) expect(hit.sourceRecordId).toBe('c07');
      });

      it('a parent scope: only the clauses whose listed lookup holds one of the policy ids', async () => {
        const source = clauseSource('scope_parent');
        const h = await serviceOver(make, clauseRows(), source, { schemas: { article: CLAUSE_SCHEMA } });
        await h.svc.reindexSource(source.name);
        const hits = await h.svc.search(SCOPE_QUERY, {
          topK: 5,
          scope: [{ object: 'policy', ids: ['p1'] }],
          executionContext: SYSTEM,
        });
        expect(lastOf(h.searched)?.scope).toEqual([{ kind: 'metadata', field: 'policy', ids: ['p1'] }]);
        const ofP1 = new Set(clauseRows().filter((r) => r.policy === 'p1').map((r) => String(r.id)));
        for (const hit of hits) expect(ofP1.has(String(hit.sourceRecordId))).toBe(true);
        if (opts.implements.scope) {
          expect(hits).toHaveLength(5);
          for (const hit of hits) expect(hit.metadata?.policy).toBe('p1');
        }
      });

      it('over the adapter with the member stripped: no out-of-scope hit is answered, and the service logs once', async () => {
        const warn = vi.fn();
        const source = clauseSource('scope_ignored');
        const h = await serviceOver(make, clauseRows(), source, {
          schemas: { article: CLAUSE_SCHEMA },
          stripScope: true,
          logger: { warn, debug: () => undefined, info: () => undefined, error: () => undefined },
        });
        await h.svc.reindexSource(source.name);
        for (const ids of [['c03', 'c07'], ['c07']]) {
          const hits = await h.svc.search(SCOPE_QUERY, { topK: 5, scope: [{ object: 'article', ids }], executionContext: READER });
          for (const hit of hits) expect(ids).toContain(hit.sourceRecordId);
        }
        const reports = warn.mock.calls.map(([message]) => String(message)).filter((m) => m.includes("outside the search's scope"));
        expect(reports).toHaveLength(1);
        expect(reports[0]).toContain("adapter 'under_test'");
      });
    });

    if (opts.implements.listDocuments) {
      describe('listDocuments', () => {
        it.each([
          ['0 documents', 0],
          ['exactly one page', 3],
          ['one page + 1', 4],
        ])('%s: every document once, no page over its limit', async (_label, n) => {
          const adapter: IKnowledgeAdapter = await make();
          const a = objectSource('a');
          if (n > 0) {
            await adapter.upsert(
              Array.from({ length: n }, (_, i) => doc(a, `d${i}`, `listed document ${i}`, `hash-${i}`)),
              ctxOf(a),
            );
          }
          const { pages, entries } = await listAll(adapter, a, 3);
          const ids = entries.map((e) => e.documentId);
          expect(new Set(ids).size).toBe(ids.length);
          expect([...ids].sort()).toEqual(Array.from({ length: n }, (_, i) => `${a.name}:d${i}`).sort());
          // 0 and 3 documents fit one page (plus, at most, an empty one after it); 4 need two.
          expect(pages).toBeLessThanOrEqual(n === 4 ? 3 : 2);
          if (n === 4) expect(pages).toBeGreaterThanOrEqual(2);
        });

        it('returns each docHash as stored, and none for a document stored without one', async () => {
          const adapter: IKnowledgeAdapter = await make();
          const a = objectSource('a');
          await adapter.upsert([doc(a, '1', 'granite quarry', 'v1:opaque-as-given'), doc(a, '2', 'marble quarry')], ctxOf(a));
          await adapter.upsert([doc(a, '1', 'granite quarry, revised', 'v1:replaced')], ctxOf(a));
          const { entries } = await listAll(adapter, a, 10);
          const byId = new Map(entries.map((e) => [e.documentId, e.docHash]));
          expect(byId.get(`${a.name}:1`)).toBe('v1:replaced');
          expect(byId.has(`${a.name}:2`)).toBe(true);
          expect(byId.get(`${a.name}:2`)).toBeUndefined();
        });

        it("lists only the source's own documents, and none that were deleted", async () => {
          const adapter: IKnowledgeAdapter = await make();
          const a = objectSource('a');
          const b = objectSource('b');
          await adapter.upsert([doc(a, '1', 'tidal pool'), doc(a, '2', 'tidal flat')], ctxOf(a));
          await adapter.upsert([doc(b, '1', 'tidal pool')], ctxOf(b));
          await adapter.delete([`${a.name}:2`], ctxOf(a));
          const { entries } = await listAll(adapter, a, 10);
          expect(entries.map((e) => e.documentId)).toEqual([`${a.name}:1`]);
        });
      });

      describe('the stored hash on hits (ADR-0161 K8, item 3)', () => {
        it("a hit carries its document's docHash as stored, and none for a document stored without one", async () => {
          const adapter: IKnowledgeAdapter = await make();
          const a = objectSource('a');
          await adapter.upsert([doc(a, '1', 'basalt quarry', 'v1:opaque-as-given'), doc(a, '2', 'basalt cliffs')], ctxOf(a));
          const hits = await adapter.search('basalt', { source: a, topK: 5 });
          const byDoc = new Map(hits.map((h) => [h.documentId, h]));
          expect(byDoc.get(`${a.name}:1`)?.docHash).toBe('v1:opaque-as-given');
          expect(byDoc.get(`${a.name}:2`)).toBeDefined();
          expect(byDoc.get(`${a.name}:2`)?.docHash).toBeUndefined();
        });

        it('a record-level search answers one hit per record, and none for a record that changed or left since it was indexed', async () => {
          const rows: Row[] = [
            { id: 'r1', body: 'lagoon reef lagoon', status: 'published' },
            { id: 'r2', body: 'lagoon reef', status: 'published' },
            { id: 'r3', body: 'lagoon shallows', status: 'published' },
          ];
          const source = objectSource('fresh', { where: { status: 'published' } });
          const h = await serviceOver(make, rows, source);
          expect(await h.svc.reindexSource(source.name)).toMatchObject({ ok: true, indexed: 3 });
          const ask = () => h.svc.search('lagoon reef', { granularity: 'record', topK: 5, executionContext: SYSTEM });
          expect((await ask()).map((x) => x.sourceRecordId).sort()).toEqual(['r1', 'r2', 'r3']);
          rows[0].body = 'lagoon reef, rewritten after indexing';
          rows[1].status = 'draft';
          const out = await ask();
          expect(out.map((x) => x.sourceRecordId)).toEqual(['r3']);
          // The stale documents are repaired in the background: r1 rewritten, r2 removed.
          await expect.poll(async () => (await ask()).map((x) => x.sourceRecordId).sort()).toEqual(['r1', 'r3']);
          expect(h.upserted.flat().filter((id) => id === `${source.name}:r1`)).toHaveLength(2);
        });
      });

      describe('through KnowledgeService.reindexSource', () => {
        it('a second complete reindex skips every unchanged document and rewrites a changed one', async () => {
          const rows = rowsOf(3);
          const source = objectSource('skip');
          const h = await serviceOver(make, rows, source);
          expect(await h.svc.reindexSource(source.name)).toMatchObject({ ok: true, indexed: 3, skipped: 0, purged: 0 });
          h.upserted.length = 0;
          expect(await h.svc.reindexSource(source.name)).toMatchObject({ ok: true, discovered: 3, indexed: 0, skipped: 3, purged: 0 });
          expect(h.upserted).toEqual([]);
          rows[1].body = 'body number 1 rewritten';
          expect(await h.svc.reindexSource(source.name)).toMatchObject({ ok: true, indexed: 1, skipped: 2, purged: 0 });
          expect(h.upserted).toEqual([[`${source.name}:r1`]]);
        });

        it('a complete reindex purges the documents of a deleted row and of a row that left where', async () => {
          const rows = rowsOf(3);
          const source = objectSource('purge', { where: { status: 'published' } });
          const h = await serviceOver(make, rows, source);
          await h.svc.reindexSource(source.name);
          rows.splice(0, 1); // r0 deleted
          rows[1].status = 'draft'; // r2 stopped matching
          expect(await h.svc.reindexSource(source.name)).toMatchObject({ ok: true, discovered: 1, purged: 2 });
          const { entries } = await listAll(h.adapter, source, 10);
          expect(entries.map((e) => e.documentId)).toEqual([`${source.name}:r1`]);
          expect((await h.adapter.search('zebra0 zebra2', { source, topK: 5 })).map((x) => x.documentId)).toEqual([]);
        });

        it('a reindex with a limit or a dryRun purges nothing', async () => {
          const rows = rowsOf(3);
          const source = objectSource('partial');
          const h = await serviceOver(make, rows, source);
          await h.svc.reindexSource(source.name);
          rows.splice(0, 1);
          expect(await h.svc.reindexSource(source.name, { limit: 10 })).toMatchObject({ ok: true, purged: null });
          expect(await h.svc.reindexSource(source.name, { dryRun: true })).toMatchObject({ ok: true, purged: null });
          expect((await listAll(h.adapter, source, 10)).entries).toHaveLength(3);
        });
      });
    } else {
      describe('without listDocuments', () => {
        it('a complete reindex rewrites every document and reports purged: null', async () => {
          const rows = rowsOf(3);
          const source = objectSource('nolist');
          const h = await serviceOver(make, rows, source);
          await h.svc.reindexSource(source.name);
          rows.splice(0, 1);
          h.upserted.length = 0;
          expect(await h.svc.reindexSource(source.name)).toMatchObject({ ok: true, indexed: 2, skipped: 0, purged: null });
          expect(h.upserted.flat()).toEqual([`${source.name}:r1`, `${source.name}:r2`]);
        });
      });
    }

    describe('the index fingerprint (ADR-0161 K7; K8, item 8)', () => {
      it('every write, delete, listing and search through the service carries one fingerprint and recipe hash', async () => {
        const rows = rowsOf(2);
        const source = objectSource('fp_carry');
        const h = await serviceOver(make, rows, source);
        expect(await h.svc.reindexSource(source.name)).toMatchObject({ ok: true, indexed: 2 });
        await h.svc.handleRecordDelete('article', 'r0');
        await h.svc.search('zebra1', { topK: 3, executionContext: SYSTEM });
        expect(h.contexts.length).toBeGreaterThan(0);
        const [first] = h.contexts;
        expect(first.index?.fingerprint).toMatch(/^fp1:[0-9a-f]{64}$/);
        expect(first.index?.recipeHash).toMatch(/^rh1:[0-9a-f]{64}$/);
        for (const ctx of h.contexts) expect(ctx.index).toEqual(first.index);
        expect(lastOf(h.searched)?.index).toEqual({ fingerprint: first.index!.fingerprint });
      });

      it('changes the fingerprint when the content recipe changes, and only the recipe hash when where or metadataFields do', async () => {
        const rows = rowsOf(1);
        const seen = async (extra: Partial<ObjectKnowledgeSource>) => {
          const h = await serviceOver(make, rows, objectSource('fp_vary', extra));
          await h.svc.reindexSource(`${SOURCE_PREFIX}fp_vary`, { limit: 10 });
          return h.contexts[0].index!;
        };
        const base = await seen({});
        expect(await seen({})).toEqual(base); // the same source, the same adapter: the same hashes
        const content = await seen({ content: ['body', 'status'] });
        expect(content.fingerprint).not.toBe(base.fingerprint);
        const where = await seen({ where: { status: 'published' } });
        expect(where.fingerprint).toBe(base.fingerprint);
        expect(where.recipeHash).not.toBe(base.recipeHash);
        const metadata = await seen({ metadataFields: [] });
        expect(metadata.fingerprint).toBe(base.fingerprint);
        expect(metadata.recipeHash).not.toBe(base.recipeHash);
      });

      if (opts.implements.builds) {
        it('a complete reindex is one beginBuild / completeBuild pair; a limit or a dryRun calls neither', async () => {
          const rows = rowsOf(3);
          const source = objectSource('fp_pair');
          const h = await serviceOver(make, rows, source);
          expect(await h.svc.reindexSource(source.name)).toMatchObject({ ok: true });
          expect(h.builds).toEqual(['begin', 'complete']);
          await h.svc.reindexSource(source.name, { limit: 10 });
          await h.svc.reindexSource(source.name, { dryRun: true });
          expect(h.builds).toEqual(['begin', 'complete']);
          expect(await h.svc.reindexSource(source.name)).toMatchObject({ ok: true });
          expect(h.builds).toEqual(['begin', 'complete', 'begin', 'complete']);
        });
      } else {
        it('without beginBuild / completeBuild a complete reindex walks as before', async () => {
          const source = objectSource('fp_nobuild');
          const h = await serviceOver(make, rowsOf(2), source);
          expect(await h.svc.reindexSource(source.name)).toMatchObject({ ok: true, indexed: 2 });
          expect(h.builds).toEqual([]);
        });
      }

      if (opts.implements.indexStatus) {
        it('indexStatus answers nothing before a build, and what the last complete build recorded after it', async () => {
          const source = objectSource('fp_status');
          const h = await serviceOver(make, rowsOf(2), source);
          const before = await h.adapter.indexStatus!(ctxOf(source));
          expect(before.recipeHash).toBeUndefined();
          expect(before.building ?? false).toBe(false);
          await h.svc.reindexSource(source.name);
          const carried = h.contexts[0].index!;
          const after = await h.adapter.indexStatus!(ctxOf(source));
          expect(after.fingerprint).toBe(carried.fingerprint);
          if (opts.implements.builds) expect(after.recipeHash).toBe(carried.recipeHash);
          expect(after.building ?? false).toBe(false);
        });
      }

      if (opts.implements.refusesOtherFingerprint) {
        it('a search under another fingerprint is refused, coded, and never answered from the stored generation', async () => {
          const adapter: IKnowledgeAdapter = await make();
          const a = objectSource('fp_search');
          await adapter.upsert([doc(a, '1', 'basalt columns')], ctxOf(a, FP_OLD));
          expect((await adapter.search('basalt', { source: a, topK: 5, index: { fingerprint: FP_OLD.fingerprint } })).length).toBe(1);
          await expectRebuildRefusal(adapter.search('basalt', { source: a, topK: 5, index: { fingerprint: FP_NEW.fingerprint } }));
        });

        it('a write under another fingerprint, with no build open for it, is refused and writes nothing', async () => {
          const adapter: IKnowledgeAdapter = await make();
          const a = objectSource('fp_write');
          await adapter.upsert([doc(a, '1', 'basalt columns')], ctxOf(a, FP_OLD));
          await expectRebuildRefusal(adapter.upsert([doc(a, '2', 'basalt quarry')], ctxOf(a, FP_NEW)));
          const hits = await adapter.search('basalt', { source: a, topK: 5, index: { fingerprint: FP_OLD.fingerprint } });
          expect(hits.map((x) => x.documentId)).toEqual([`${a.name}:1`]);
        });

        it('through KnowledgeService: a changed recipe refuses the source by name, and the call whole only when none answers', async () => {
          const rows = rowsOf(2);
          const stale = objectSource('fp_stale');
          const h = await serviceOver(make, rows, stale);
          await h.svc.reindexSource(stale.name);
          // The content list changes: a new fingerprint the stored index was not built under.
          h.svc.registerSource(objectSource('fp_stale', { content: ['body', 'status'] }));
          const whole = await h.svc.search('zebra1', { topK: 5, executionContext: SYSTEM }).then(
            () => undefined,
            (e: unknown) => e,
          );
          expect(whole).toMatchObject({ code: REBUILD_REQUIRED, status: 409, refused: [{ sourceId: stale.name, code: REBUILD_REQUIRED }] });
          // A second source that can be searched answers; the stale one is named, never read as empty.
          const fresh = objectSource('fp_fresh');
          h.svc.registerSource(fresh);
          await h.svc.reindexSource(fresh.name);
          const report = await h.svc.searchWithRefusals('zebra1', { topK: 5, executionContext: SYSTEM });
          expect(report.hits.map((x) => x.sourceId)).toEqual([fresh.name]);
          expect(report.refused).toEqual([expect.objectContaining({ sourceId: stale.name, code: REBUILD_REQUIRED, status: 409 })]);
          expect((await h.svc.search('zebra1', { topK: 5, executionContext: SYSTEM })).map((x) => x.sourceId)).toEqual([fresh.name]);
        });
      }

      if (opts.implements.generations) {
        it('a build under a new fingerprint fills a new generation and switches to it at completeBuild; the old one answers its own fingerprint until then', async () => {
          const adapter: IKnowledgeAdapter = await make();
          const a = objectSource('fp_gen');
          await adapter.upsert([doc(a, '1', 'granite quarry')], ctxOf(a, FP_OLD));
          await adapter.beginBuild!(ctxOf(a, FP_NEW));
          expect((await adapter.indexStatus?.(ctxOf(a)))?.building ?? true).toBe(true);
          await adapter.upsert([doc(a, '1', 'marble quarry')], ctxOf(a, FP_NEW));
          // Resumed, not restarted: a second beginBuild for the same fingerprint keeps what was written.
          await adapter.beginBuild!(ctxOf(a, FP_NEW));
          await expectRebuildRefusal(adapter.search('quarry', { source: a, topK: 5, index: { fingerprint: FP_NEW.fingerprint } }));
          const old = await adapter.search('quarry', { source: a, topK: 5, index: { fingerprint: FP_OLD.fingerprint } });
          expect(old.map((x) => x.snippet)).toEqual(['granite quarry']);
          await adapter.completeBuild!(ctxOf(a, FP_NEW));
          const now = await adapter.search('quarry', { source: a, topK: 5, index: { fingerprint: FP_NEW.fingerprint } });
          expect(now.map((x) => x.snippet)).toEqual(['marble quarry']);
          await expectRebuildRefusal(adapter.search('quarry', { source: a, topK: 5, index: { fingerprint: FP_OLD.fingerprint } }));
          expect(await adapter.indexStatus?.(ctxOf(a))).toEqual({ fingerprint: FP_NEW.fingerprint, recipeHash: FP_NEW.recipeHash });
        });

        it('through KnowledgeService: a complete reindex after a recipe change builds the new generation and search answers again', async () => {
          const rows = rowsOf(2);
          const source = objectSource('fp_rebuild');
          const h = await serviceOver(make, rows, source);
          await h.svc.reindexSource(source.name);
          h.svc.registerSource(objectSource('fp_rebuild', { content: ['body', 'status'] }));
          await expectRebuildRefusal(h.svc.search('zebra1', { topK: 5, executionContext: SYSTEM }));
          expect(await h.svc.reindexSource(source.name)).toMatchObject({ ok: true, indexed: 2, skipped: 0 });
          const hits = await h.svc.search('zebra1', { topK: 5, executionContext: SYSTEM });
          expect(hits.map((x) => x.documentId)).toEqual([`${source.name}:r1`]);
        });
      }
    });

    describe('dropSource (ADR-0161 K8, item 4)', () => {
      if (opts.implements.dropSource) {
        it("removes every document of the source and none of another's; dropping a source it holds nothing for is no error", async () => {
          const adapter: IKnowledgeAdapter = await make();
          const a = objectSource('drop_a');
          const b = objectSource('drop_b');
          await adapter.upsert([doc(a, '1', 'granite quarry'), doc(a, '2', 'granite bridge')], ctxOf(a));
          await adapter.upsert([doc(b, '1', 'granite cliffs')], ctxOf(b));
          await adapter.dropSource!(ctxOf(a));
          expect(await adapter.search('granite', { source: a, topK: 5 })).toEqual([]);
          expect((await adapter.search('granite', { source: b, topK: 5 })).map((x) => x.documentId)).toEqual([`${b.name}:1`]);
          if (opts.implements.listDocuments) {
            expect((await listAll(adapter, a, 10)).entries).toEqual([]);
            expect((await listAll(adapter, b, 10)).entries.map((e) => e.documentId)).toEqual([`${b.name}:1`]);
          }
          // Twice, and for a source it has never seen: neither is an error.
          await expect(adapter.dropSource!(ctxOf(a))).resolves.toBeUndefined();
          await expect(adapter.dropSource!(ctxOf(objectSource('drop_never')))).resolves.toBeUndefined();
        });

        if (opts.implements.indexStatus) {
          it('after it indexStatus answers as for a source never built, and the source builds again from nothing', async () => {
            const source = objectSource('drop_status');
            const h = await serviceOver(make, rowsOf(2), source);
            await h.svc.reindexSource(source.name);
            expect((await h.adapter.indexStatus!(ctxOf(source))).fingerprint).toBeDefined();
            await h.adapter.dropSource!(ctxOf(source));
            const after = await h.adapter.indexStatus!(ctxOf(source));
            expect(after.fingerprint).toBeUndefined();
            expect(after.recipeHash).toBeUndefined();
            expect(after.building ?? false).toBe(false);
            expect(await h.svc.readIndexState(source.name)).toMatchObject({ state: 'nothing', due: true });
            expect(await h.svc.reindexSource(source.name)).toMatchObject({ ok: true, indexed: 2 });
            expect((await h.svc.search('zebra1', { topK: 5, executionContext: SYSTEM })).length).toBeGreaterThan(0);
          });
        }

        if (opts.implements.generations) {
          it('removes the generation under construction too: a build left open before the drop does not survive it', async () => {
            const adapter: IKnowledgeAdapter = await make();
            const a = objectSource('drop_building');
            await adapter.beginBuild!(ctxOf(a, FP_OLD));
            await adapter.upsert([doc(a, '1', 'obsidian shards')], ctxOf(a, FP_OLD));
            await adapter.completeBuild!(ctxOf(a, FP_OLD));
            await adapter.beginBuild!(ctxOf(a, FP_NEW));
            await adapter.upsert([doc(a, '2', 'obsidian mirror')], ctxOf(a, FP_NEW));
            await adapter.dropSource!(ctxOf(a));
            const status = await adapter.indexStatus?.(ctxOf(a));
            if (status !== undefined) {
              expect(status.fingerprint).toBeUndefined();
              expect(status.building ?? false).toBe(false);
            }
            // Nothing of either generation answers, under either fingerprint or none.
            expect(await adapter.search('obsidian', { source: a, topK: 5 })).toEqual([]);
          });
        }
      }

      it('through KnowledgeService: removing a metadata item\'s source drops its index, or says once that the adapter kept it', async () => {
        const source = objectSource('drop_item');
        const warn = vi.fn();
        const h = await serviceOver(make, rowsOf(2), source, { logger: { warn } });
        // The suite registers through the code door; the removal under test is
        // the metadata door's, so the source is registered there instead.
        h.svc.unregisterSource(source.name);
        const entry = h.svc.registerMetadataSource(source);
        await h.svc.reindexSource(source.name);
        expect((await h.adapter.search('zebra1', { source: entry.handed, topK: 5 })).length).toBeGreaterThan(0);
        await h.svc.dropMetadataSource(entry.key);
        expect(h.svc.getSource(source.name)).toBeUndefined();
        const left = await h.adapter.search('zebra1', { source: entry.handed, topK: 5 });
        const kept = warn.mock.calls.filter(([line]) => /its index was not dropped/.test(String(line)));
        if (opts.implements.dropSource) {
          expect(left).toEqual([]);
          expect(kept).toEqual([]);
        } else {
          expect(left.length).toBeGreaterThan(0);
          expect(kept).toHaveLength(1);
          expect(String(kept[0][0])).toContain(`'${source.name}'`);
        }
      });
    });

    describe('the chunk channel (ADR-0161 K8, item 5)', () => {
      const longBody =
        'Glaciers carve valleys over centuries. Their ice holds ancient air bubbles. ' +
        'Harbour cranes unload containers at night. The night shift starts at ten. ' +
        'Copper wire conducts heat and electricity well. It is drawn through dies.';
      const splitSource = (id: string) =>
        objectSource(id, { split: { strategy: 'recursive', maxChars: 80, minChars: 0 } } as Partial<ObjectKnowledgeSource>);

      if (opts.implements.chunks) {
        it("receives the service's passages, cut once, and indexes them as given", async () => {
          const source = splitSource('chunks');
          const rows: Row[] = [{ id: 'r1', body: longBody, status: 'published' }];
          const h = await serviceOver(make, rows, source);
          expect(await h.svc.reindexSource(source.name)).toMatchObject({ ok: true, indexed: 1, failed: 0, failures: [] });
          const [sent] = h.received;
          const expected = splitDocument(
            sent,
            resolveSplit({
              split: (source.source as ObjectKnowledgeSource).split,
              maxInputTokens: h.adapter.embedding?.maxInputTokens,
            }),
          );
          if (!expected.ok) throw new Error(expected.reason);
          expect(expected.chunks.length).toBeGreaterThan(1);
          expect(sent.chunks).toEqual(expected.chunks);
          // Indexed as given: a hit is one of those passages, by id and text.
          const third = expected.chunks.find((c) => c.content.includes('Copper'))!;
          const hits = await h.adapter.search('copper wire electricity', { source, topK: 3 });
          expect(hits[0]).toMatchObject({ chunkId: third.id, documentId: sent.id, snippet: third.content });
        });

        it('a hit carries the heading path of its passage, and none for a passage without one', async () => {
          const adapter: IKnowledgeAdapter = await make();
          const a = objectSource('headings');
          const id = `${a.name}:1`;
          await adapter.upsert(
            [{
              id, sourceId: a.name, sourceRecordId: '1', content: 'fjord ferry timetable. fjord glacier', metadata: {},
              chunks: [
                { id: `${id}#0`, documentId: id, index: 0, content: 'fjord ferry timetable', headingPath: ['Travel', 'Ferries'] },
                { id: `${id}#1`, documentId: id, index: 1, content: 'fjord glacier' },
              ],
            }],
            ctxOf(a),
          );
          const hits = await adapter.search('fjord ferry glacier', { source: a, topK: 5 });
          const byChunk = new Map(hits.map((x) => [x.chunkId, x]));
          expect(byChunk.get(`${id}#0`)?.headingPath).toEqual(['Travel', 'Ferries']);
          expect(byChunk.get(`${id}#1`)).toBeDefined();
          expect(byChunk.get(`${id}#1`)?.headingPath).toBeUndefined();
        });

        it("a whole document over the embedder's budget is removed and reported, never truncated", async () => {
          const source = objectSource('whole', { split: { strategy: 'whole' } } as Partial<ObjectKnowledgeSource>);
          const rows: Row[] = [
            { id: 'r1', body: 'short tundra note', status: 'published' },
            { id: 'r2', body: longBody, status: 'published' },
          ];
          // 60 tokens: a 48-token budget, which the short row fits and the long one does not.
          const h = await serviceOver(make, rows, source, { maxInputTokens: 60 });
          const first = await h.svc.reindexSource(source.name);
          expect(first).toMatchObject({ ok: true, discovered: 2, indexed: 1, failed: 1 });
          expect(first.failures).toEqual([{ documentId: `${source.name}:r2`, reason: expect.stringContaining("split 'whole'") }]);
          expect(await h.adapter.search('glaciers copper', { source, topK: 5 })).toEqual([]);
          // A document that fit and then grew past the budget leaves the index too.
          rows[0].body = `tundra ${longBody}`;
          const second = await h.svc.reindexSource(source.name);
          expect(second).toMatchObject({ ok: true, failed: 2 });
          expect((await h.adapter.search('tundra', { source, topK: 5 })).map((x) => x.documentId)).toEqual([]);
        });
      } else {
        it('receives whole documents, never chunks, whatever the source splits by or the budget', async () => {
          const source = splitSource('nochunks');
          const rows: Row[] = [{ id: 'r1', body: longBody, status: 'published' }];
          const h = await serviceOver(make, rows, source, { maxInputTokens: 20 });
          expect(await h.svc.reindexSource(source.name)).toMatchObject({ ok: true, indexed: 1, failed: 0 });
          expect(h.received).toHaveLength(1);
          expect(h.received[0].content).toBe(longBody);
          expect('chunks' in h.received[0]).toBe(false);
        });
      }
    });
  });
}
