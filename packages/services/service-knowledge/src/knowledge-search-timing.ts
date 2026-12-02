// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * One structured timing line per knowledge search: where the time of a
 * `search_knowledge` call goes, segment by segment, on a hosted deployment
 * where nothing else can say it.
 *
 * ## The line
 *
 * Message {@link SEARCH_TIMING_MESSAGE}, its object under the meta field
 * {@link SEARCH_TIMING_FIELD} ({@link SearchTimingLine}). Logged once per
 * `KnowledgeService.searchWithRefusals` (the call `search_knowledge` makes on
 * every door, and `search` itself), when the search ends, answered, refused
 * or thrown. At `info` on a cloud-hosted runtime (`isCloudManaged()`,
 * `OS_CLOUD_MANAGED=1`), at `debug` everywhere else; on by default, no switch.
 *
 * It carries numbers, flags and source ids only. ⛔ Never the question, a
 * record id, a passage or anything a hit holds: those are customer content,
 * and a log line outlives the access rules that guard them. A scope is
 * counted (terms, ids), never listed.
 *
 * ## The segments, and the shape they share with the pgvector bench
 *
 * Each segment is a SUM of milliseconds over the awaited calls of that kind
 * in the search, named as the pgvector segment bench
 * (`packages/plugins/knowledge-pgvector/bench/instrument.mjs`) names the same
 * cost, so one vocabulary reads both stores:
 *
 * | segment              | measured                                        | bench name |
 * |:---------------------|:------------------------------------------------|:-----------|
 * | `total`              | the whole search, here                          | the call's wall time |
 * | `embed`              | the query's one embedding (`embedQuery`), here  | `embed` |
 * | `visible_ids`        | the caller's readable record ids, read before ranking, here | `visible_ids` |
 * | `permission_recheck` | every hit re-read as the caller, both rounds, here | `permission_recheck` |
 * | `queue_wait`         | reported by the store: the time its search calls waited before the store ran their work | `pool_wait` |
 * | `statements`         | reported by the store: its database requests, with `statements` the count | `ranking` + `other_sql` |
 *
 * A segment that did not run is `null`, never `0`: no embedding under
 * `keyword`, no visible-ids read for a system caller, and `queue_wait` and
 * `statements` for a store that reports none (`0` means the store reported and
 * measured nothing, `null` that it reported nothing).
 *
 * ## How a store's numbers reach this line, with no contract field
 *
 * The store publishes one message per `search` call on the Node diagnostics
 * channel {@link ADAPTER_SEARCH_TIMING_CHANNEL}: `{ queueWaitMs, statements,
 * statementMs }`, numbers only. `node:diagnostics_channel` delivers a message
 * to its subscribers synchronously, in the publisher's async context, and the
 * store publishes from inside the `search` call this service awaits — so the
 * subscriber here reads the search the message belongs to from its own
 * `AsyncLocalStorage`, and needs no id passed through `AdapterSearchOptions`.
 * Two searches running side by side are each credited with their own calls
 * (which keeps holding once a store runs reads concurrently). A store that
 * does not publish leaves its two segments `null`. Nothing is published, and
 * the store measures nothing, while no service has subscribed.
 *
 * ## What it costs
 *
 * A few `performance.now()` reads and one `AsyncLocalStorage` scope per
 * search, one synchronous channel message per store call, one log line. No
 * database read, no embedding call, nothing awaited that the search did not
 * already await.
 */

import { AsyncLocalStorage } from 'node:async_hooks';
import { subscribe } from 'node:diagnostics_channel';
import type { AdapterScopeTerm } from '@objectstack/spec/contracts';
import { isCloudManaged } from '@objectstack/core';
import type { KnowledgeLogger, SearchTarget } from './knowledge-service-top-level.js';

/** The message of the timing line. */
export const SEARCH_TIMING_MESSAGE = '[knowledge] search timing';

/** The meta field that holds the line's object ({@link SearchTimingLine}). */
export const SEARCH_TIMING_FIELD = 'knowledgeSearchTiming';

/**
 * The diagnostics channel a store publishes its per-`search` timing on. A
 * store names it as a string of its own (it depends on no service package);
 * the store's tests pin the two spellings to each other through the real
 * service.
 */
export const ADAPTER_SEARCH_TIMING_CHANNEL = 'objectstack:knowledge-adapter:search-timing';

/** The segments a line's `ms` carries, in order. */
export const SEARCH_TIMING_SEGMENTS = Object.freeze([
  'total',
  'embed',
  'queue_wait',
  'statements',
  'visible_ids',
  'permission_recheck',
] as const);

export type SearchTimingSegment = (typeof SEARCH_TIMING_SEGMENTS)[number];

/** One source a search asked, as the line names it. */
export interface SearchTimingSource {
  /** The source's face (`NAMESPACE-NAME`, or the bare name), as an answer names it. */
  id: string;
  /** The retrieval mode the store was told; `null` when it was told none. */
  mode: string | null;
  /**
   * The record scope the store ranked within — the caller's, or the readable
   * records the search narrowed it to — counted, never listed; `null` when
   * the source was searched unscoped.
   */
  scope: { kind: 'record' | 'metadata' | 'mixed'; terms: number; ids: number } | null;
}

/** The object of one timing line. */
export interface SearchTimingLine {
  sources: SearchTimingSource[];
  topK: number;
  /** Whether the search grouped by a metadata field (never which). */
  groupBy: boolean;
  /** The hits the search answered. */
  hits: number;
  /** How many sources were named refused. */
  refused: number;
  /** Whether a second round asked the saturated sources again. */
  refill: boolean;
  /** Whether the search threw (a whole refusal, a failure) instead of answering. */
  failed: boolean;
  /** The store's database requests in this search; `null` when no store reported. */
  statements: number | null;
  /** Milliseconds per segment, each a sum; `null` when the segment did not run. */
  ms: Record<SearchTimingSegment, number | null>;
}

/** What one search records while it runs. */
interface SearchRecord {
  readonly started: number;
  readonly ms: { embed: number | null; visible_ids: number | null; permission_recheck: number | null };
  store: { queueWaitMs: number; statements: number; statementMs: number } | undefined;
  sources: SearchTimingSource[];
  refill: boolean;
  closed: boolean;
}

const searches = new AsyncLocalStorage<SearchRecord>();

const now = (): number => performance.now();

const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0;

/** A store's message ({@link ADAPTER_SEARCH_TIMING_CHANNEL}), credited to the search it was published in. */
function onStoreTiming(message: unknown): void {
  const record = searches.getStore();
  if (record === undefined || record.closed || message === null || typeof message !== 'object') return;
  const { queueWaitMs, statements, statementMs } = message as Record<string, unknown>;
  if (!finite(queueWaitMs) || !finite(statements) || !finite(statementMs)) return;
  const store = (record.store ??= { queueWaitMs: 0, statements: 0, statementMs: 0 });
  store.queueWaitMs += queueWaitMs;
  store.statements += statements;
  store.statementMs += statementMs;
}

let subscribed = false;

function subscribeOnce(): void {
  if (subscribed) return;
  subscribe(ADAPTER_SEARCH_TIMING_CHANNEL, onStoreTiming);
  subscribed = true;
}

/** Whether the line goes out at `info`: on a cloud-hosted runtime only. */
function hosted(): boolean {
  try {
    return isCloudManaged();
  } catch {
    // A switch the kernel refuses has already refused the boot; a level is no place to say it again.
    return false;
  }
}

const rounded = (ms: number): number => Math.round(ms * 10) / 10;

/**
 * Run `work` as one timed search and log its line when it ends, answered or
 * thrown; answers or throws what `work` does. `face` names a source by its
 * face, as an answer names it.
 */
export async function timedSearch<T extends { hits: readonly unknown[]; refused: readonly unknown[] }>(
  logger: KnowledgeLogger | undefined,
  shape: { topK: number; groupBy: boolean },
  face: (key: string) => string,
  work: () => Promise<T>,
): Promise<T> {
  subscribeOnce();
  const record: SearchRecord = {
    started: now(),
    ms: { embed: null, visible_ids: null, permission_recheck: null },
    store: undefined,
    sources: [],
    refill: false,
    closed: false,
  };
  let answered: T | undefined;
  try {
    answered = await searches.run(record, work);
    return answered;
  } finally {
    record.closed = true;
    const total = now() - record.started;
    const line: SearchTimingLine = {
      sources: record.sources.map((source) => ({ ...source, id: face(source.id) })),
      topK: shape.topK,
      groupBy: shape.groupBy,
      hits: answered?.hits.length ?? 0,
      refused: answered?.refused.length ?? 0,
      refill: record.refill,
      failed: answered === undefined,
      statements: record.store?.statements ?? null,
      ms: {
        total: rounded(total),
        embed: record.ms.embed === null ? null : rounded(record.ms.embed),
        queue_wait: record.store === undefined ? null : rounded(record.store.queueWaitMs),
        statements: record.store === undefined ? null : rounded(record.store.statementMs),
        visible_ids: record.ms.visible_ids === null ? null : rounded(record.ms.visible_ids),
        permission_recheck: record.ms.permission_recheck === null ? null : rounded(record.ms.permission_recheck),
      },
    };
    const meta = { [SEARCH_TIMING_FIELD]: line };
    if (hosted()) logger?.info?.(SEARCH_TIMING_MESSAGE, meta);
    else logger?.debug?.(SEARCH_TIMING_MESSAGE, meta);
  }
}

/**
 * `work`, its time added to `segment` of the search it runs in; outside a
 * timed search, or when `reads` says the call reads nothing (the permission
 * re-check of a system caller answers the hits as they are), `work` alone,
 * so the segment stays `null`.
 */
export async function timedSegment<T>(
  segment: 'embed' | 'visible_ids' | 'permission_recheck',
  work: () => Promise<T>,
  reads = true,
): Promise<T> {
  const record = searches.getStore();
  if (record === undefined || !reads) return work();
  const started = now();
  try {
    return await work();
  } finally {
    if (!record.closed) record.ms[segment] = (record.ms[segment] ?? 0) + (now() - started);
  }
}

/** The kind and size of a source's scope terms, never their ids. */
function scopeOf(terms: readonly AdapterScopeTerm[] | undefined): SearchTimingSource['scope'] {
  if (terms === undefined) return null;
  const kinds = new Set(terms.map((term) => term.kind));
  return {
    kind: kinds.size > 1 ? 'mixed' : kinds.has('metadata') ? 'metadata' : 'record',
    terms: terms.length,
    ids: terms.reduce((sum, term) => sum + term.ids.length, 0),
  };
}

/** The sources the search planned to ask (`planSearches`), each by its key, its mode and its scope's size. */
export function noteSearchTargets(targets: readonly SearchTarget[]): void {
  const record = searches.getStore();
  if (record === undefined) return;
  record.sources = targets.map((target) => ({
    id: target.source.name,
    mode: target.retrieval?.mode ?? null,
    scope: scopeOf(target.scope),
  }));
}

/** The search ran its refill round. */
export function noteRefill(): void {
  const record = searches.getStore();
  if (record !== undefined) record.refill = true;
}
