// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The keyword terms of a search, cut once by the knowledge service (ADR-0161,
 * the dated note of 2026-12-05 under K8; objectstack#38710, step 2).
 *
 * The service cuts the question with the kernel's segmenter
 * (`ISegmenterService`, resolved where a search cuts, never at boot) and the
 * administrator's 检索词条 (`sys_search_term`), and hands the terms to every
 * adapter it searches as `AdapterSearchOptions.keywordTerms`. With no
 * segmenter composed it hands none, and each adapter cuts the question with
 * `keywordTerms` of `@objectstack/core`, as before.
 *
 * ## The entries a source's question is cut with
 *
 * Every record of `sys_search_term`, enabled or not, as the contract's
 * `SegmenterEntry` (`enabled` a boolean: a disabled entry withdraws the same
 * term of the same kind below it). The entries with no source (`''`, or NULL
 * on a row written before the plugin stored `''`) come first, then the
 * source's own, each by `created_at`, then `id`. ⛔ Never by `updated_at`:
 * disabling one of two duplicates would then move it after its enabled twin
 * and withdraw it. A record names a source by its face (`NAMESPACE-NAME` for a
 * package's source, the bare name otherwise); one naming a source that is not
 * registered is refused at write ({@link bindSearchTermHooks}), and one left
 * naming a source that is gone since is said once at `warn` when it is read.
 *
 * ## How fresh the read is
 *
 * One read for the whole service, which a kernel holds once (so one per
 * environment), cached and dropped:
 *
 * - at once on this replica, when a record is written (the engine's
 *   after-write hooks, {@link bindSearchTermHooks});
 * - on a peer, when the cluster channel {@link SEARCH_TERM_CHANGE_CLUSTER_CHANNEL}
 *   carries that write's address (lane 6 of `MetadataClusterBridgePlugin`);
 * - after {@link SEARCH_TERMS_TTL_MS} in any case, because that channel
 *   delivers at most once.
 */

import type { IDataEngine, IPubSub, ISegmenterService, SegmenterEntry } from '@objectstack/spec/contracts';
import { DEFAULT_SEGMENTER_PURPOSE } from '@objectstack/spec/contracts';
import type { KnowledgeLogger } from './knowledge-service-top-level.js';

/** The administrator's search words (`@objectstack/platform-objects`, registered by `SegmenterServicePlugin`). */
export const SEARCH_TERM_OBJECT = 'sys_search_term';

/** The wire name of a search-term write: lane 6 of `MetadataClusterBridgePlugin`. */
export const SEARCH_TERM_CHANGE_CLUSTER_CHANNEL = 'search-term.changed';

/**
 * Payload for {@link SEARCH_TERM_CHANGE_CLUSTER_CHANNEL}. ⭐ A signal, never
 * content: a receiver drops its cache and reads the shared table again, so a
 * duplicate or re-ordered delivery converges the same.
 */
export interface ClusterSearchTermChangePayload {
  /** Origin nodeId, for loopback suppression. */
  originNode?: string;
  /** ISO 8601 time the write completed on the origin node. */
  at: string;
}

/** How long a read of the entries is served before it is read again, whatever the channel said. */
export const SEARCH_TERMS_TTL_MS = 30_000;

/** The most entries read; past it the rest are not applied, and that is said at `warn`. */
export const SEARCH_TERMS_READ_LIMIT = 10_000;

const SYSTEM_CONTEXT = { positions: [], permissions: [], systemPermissions: [], isSystem: true };

/** An entry and the source it is scoped to (`''`: every source). */
interface StoredEntry {
  source: string;
  entry: SegmenterEntry;
}

export interface KnowledgeSearchTermsDeps {
  engine?: IDataEngine;
  resolveSegmenter?: () => ISegmenterService | undefined;
  logger?: KnowledgeLogger;
  /** The faces of the registered sources, read when entries are read. */
  sourceFaces: () => readonly string[];
}

/**
 * A stored boolean as a boolean. A SQL driver answers a boolean column as
 * `true`/`false` or as `1`/`0`; `enabled` is required with the default `true`.
 */
function storedBoolean(value: unknown): boolean {
  return !(value === false || value === 0);
}

/** A stored source: NULL and `''` both mean every source. */
function storedSource(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

/**
 * A term's stored key: NFKC, trimmed, lower case, character by character. The
 * rule `term_key` is written by (`keyOf`, `@objectstack/service-segmenter`,
 * which this package does not depend on at run time) and the segmenter
 * contract's comparison of an entry (`SegmenterEntry.term`, NFKC and
 * case-insensitive); the two are pinned equal by this package's tests.
 */
export function termKeyOf(term: string): string {
  return [...term.normalize('NFKC').trim()].map((c) => c.toLowerCase()).join('');
}

export class KnowledgeSearchTerms {
  private cache: { at: number; entries: Promise<StoredEntry[]> } | undefined;
  private pubsub: IPubSub | undefined;
  private nodeId: string | undefined;
  private unsubscribe: (() => void) | undefined;
  private readonly unknownSourcesReported = new Set<string>();
  private readFailureReported = false;

  constructor(private readonly deps: KnowledgeSearchTermsDeps) {}

  /**
   * The terms to hand the adapter for `query` on the source whose face is
   * `face`, or `undefined` when no segmenter is composed (the adapter then
   * cuts the question itself).
   */
  async termsFor(query: string, face: string): Promise<string[] | undefined> {
    return (await this.cutFor(query, face))?.terms;
  }

  /**
   * {@link termsFor}'s one cut, with the stop words it dropped when the
   * segmenter reports them (`ISegmenterService.cut`; absent: `stopWords` is
   * absent, not reported). `face` `''` cuts with the unscoped entries alone.
   * The administrator's term preview reads it (`knowledge-term-preview.ts`),
   * so the preview and search cannot cut a question two ways.
   */
  async cutFor(query: string, face: string): Promise<{ terms: string[]; stopWords?: string[] } | undefined> {
    try {
      const segmenter = this.deps.resolveSegmenter?.();
      if (segmenter === undefined) return undefined;
      const stored = await this.entries();
      const entries = [
        ...stored.filter((e) => e.source === ''),
        ...(face === '' ? [] : stored.filter((e) => e.source === face)),
      ].map((e) => e.entry);
      const options = { purpose: DEFAULT_SEGMENTER_PURPOSE, entries };
      if (typeof segmenter.cut === 'function') return segmenter.cut(query, options);
      return { terms: segmenter.keywordTerms(query, options) };
    } catch (err) {
      // The adapter's own cut answers instead; never the adapter's failure.
      this.deps.logger?.warn?.(
        `[knowledge] the segmenter could not be reached or could not cut a question (${String(
          (err as { message?: unknown } | undefined)?.message ?? err,
        )}); the store cuts it by sliding windows instead.`,
      );
      return undefined;
    }
  }

  /**
   * The stored keys ({@link termKeyOf}) of the entries scoped to the source
   * whose face is `face`, of either kind, enabled or not: the terms Add as
   * Stop Word answers `exists` for (`knowledge-stop-word-add.ts`), so the
   * term preview does not offer them. Read from the one cached read the cut
   * applies; `face` `''` answers none, and a failed read answers none.
   */
  async scopedTermKeys(face: string): Promise<ReadonlySet<string>> {
    if (face === '') return new Set();
    const stored = await this.entries();
    return new Set(stored.filter((e) => e.source === face).map((e) => termKeyOf(e.entry.term)));
  }

  /** A record was written on this replica: drop the cache, and tell the peers. */
  changed(): void {
    this.cache = undefined;
    const pubsub = this.pubsub;
    if (!pubsub) return;
    const payload: ClusterSearchTermChangePayload = { originNode: this.nodeId, at: new Date().toISOString() };
    const warn = (err: unknown): void =>
      this.deps.logger?.warn?.(
        `[knowledge] publishing a search-term change to peer replicas failed (${String(
          (err as { message?: unknown } | undefined)?.message ?? err,
        )}); peers read it within ${SEARCH_TERMS_TTL_MS / 1000} s.`,
      );
    try {
      void pubsub.publish(SEARCH_TERM_CHANGE_CLUSTER_CHANNEL, payload).catch(warn);
    } catch (err) {
      warn(err);
    }
  }

  /** Listen to the peers' writes (lane 6 of `MetadataClusterBridgePlugin`). */
  attach(pubsub: IPubSub, nodeId: string): () => void {
    this.detach();
    this.pubsub = pubsub;
    this.nodeId = nodeId;
    this.unsubscribe = pubsub.subscribe<ClusterSearchTermChangePayload>(SEARCH_TERM_CHANGE_CLUSTER_CHANNEL, (msg) => {
      // Loopback guard: this replica dropped its cache at the write.
      if (msg.payload?.originNode !== undefined && msg.payload.originNode === this.nodeId) return;
      this.cache = undefined;
    });
    return () => this.detach();
  }

  /** After a cluster outage: a lost message is answered by reading again. */
  resync(): void {
    this.cache = undefined;
  }

  private detach(): void {
    this.unsubscribe?.();
    this.unsubscribe = undefined;
    this.pubsub = undefined;
    this.nodeId = undefined;
  }

  private entries(): Promise<StoredEntry[]> {
    const now = Date.now();
    if (this.cache !== undefined && now - this.cache.at < SEARCH_TERMS_TTL_MS) return this.cache.entries;
    // A failed read (said once by `read`) cuts with the platform words alone,
    // and is not served past its own search: the next one reads again.
    const entries: Promise<StoredEntry[]> = this.read().catch(() => {
      if (this.cache?.entries === entries) this.cache = undefined;
      return [];
    });
    this.cache = { at: now, entries };
    return entries;
  }

  private async read(): Promise<StoredEntry[]> {
    const engine = this.deps.engine;
    if (engine === undefined) return [];
    let rows: Array<Record<string, unknown>>;
    try {
      rows = (await engine.find(SEARCH_TERM_OBJECT, {
        orderBy: [{ field: 'created_at', order: 'asc' }, { field: 'id', order: 'asc' }],
        limit: SEARCH_TERMS_READ_LIMIT,
        context: SYSTEM_CONTEXT,
      } as never)) as Array<Record<string, unknown>>;
    } catch (err) {
      if (!this.readFailureReported) {
        this.readFailureReported = true;
        this.deps.logger?.warn?.(
          `[knowledge] the search words (${SEARCH_TERM_OBJECT}) could not be read (${String(
            (err as { message?: unknown } | undefined)?.message ?? err,
          )}), so questions are cut with the platform words alone until a read succeeds.`,
        );
      }
      throw err;
    }
    this.readFailureReported = false;
    if (rows.length >= SEARCH_TERMS_READ_LIMIT) {
      this.deps.logger?.warn?.(
        `[knowledge] ${SEARCH_TERM_OBJECT} holds ${SEARCH_TERMS_READ_LIMIT} entries or more; only the first ` +
          `${SEARCH_TERMS_READ_LIMIT} by created_at are applied.`,
      );
    }
    const faces = new Set(this.deps.sourceFaces());
    const out: StoredEntry[] = [];
    for (const row of rows) {
      const source = storedSource(row.knowledge_source);
      if (source !== '' && !faces.has(source) && !this.unknownSourcesReported.has(source)) {
        this.unknownSourcesReported.add(source);
        this.deps.logger?.warn?.(
          `[knowledge] search words name the knowledge source '${source}', which is not registered, so they apply to ` +
            'no search. Correct their Knowledge Source in Setup → Integrations & Developer → Search Terms, or clear it to apply them to every source.',
        );
      }
      out.push({
        source,
        entry: {
          term: String(row.term ?? ''),
          kind: row.kind as SegmenterEntry['kind'],
          ...(typeof row.purpose === 'string' ? { purpose: row.purpose as SegmenterEntry['purpose'] } : {}),
          enabled: storedBoolean(row.enabled),
        },
      });
    }
    return out;
  }
}

/** The engine slice the hooks bind through: `ObjectQL`'s hook registry. */
export interface SearchTermHookEngine {
  registerHook(
    event: string,
    handler: (context: unknown) => Promise<void> | void,
    options?: { object?: string; packageId?: string },
  ): void;
  unregisterHooksByPackage?(packageId: string): number;
  runAfterOpenUnitsCommit?(body: () => void): void;
}

/** The hook registry's package id for these hooks (unbound by it at teardown). */
export const SEARCH_TERM_HOOK_PACKAGE = 'service-knowledge:search-terms';

/** The slice of `KnowledgeService` the hooks drive. */
export interface SearchTermHookService {
  describeSources(): ReadonlyArray<{ id: string }>;
  searchTermsChanged(): void;
}

/**
 * Bind the knowledge service's hooks on `sys_search_term`: every write drops
 * the service's cache (and tells the peers) once it commits, and a record
 * naming a knowledge source no registered source answers to is refused with
 * `400 VALIDATION_ERROR` (ADR-0112), naming the field, since it would apply to
 * no search. Answers
 * whether the engine takes hooks.
 */
export function bindSearchTermHooks(engine: SearchTermHookEngine | undefined, service: SearchTermHookService): boolean {
  if (!engine || typeof engine.registerHook !== 'function') return false;
  engine.unregisterHooksByPackage?.(SEARCH_TERM_HOOK_PACKAGE);
  const options = { object: SEARCH_TERM_OBJECT, packageId: SEARCH_TERM_HOOK_PACKAGE };
  const checkSource = (context: unknown): void => {
    const data = (context as { input?: { data?: Record<string, unknown> } } | undefined)?.input?.data;
    const source = storedSource(data?.knowledge_source);
    if (source === '') return;
    const faces = service.describeSources().map((d) => d.id);
    if (faces.includes(source)) return;
    const message =
      `No knowledge source is named '${source}', so this search word would apply to no search. ` +
      `Name one of the registered sources${faces.length > 0 ? ` (${faces.join(', ')})` : ''}, or leave Knowledge Source empty to apply it to every source.`;
    throw Object.assign(new Error(message), {
      code: 'VALIDATION_ERROR',
      status: 400,
      fields: [{ field: 'knowledge_source', code: 'invalid_reference', message }],
    });
  };
  engine.registerHook('beforeInsert', checkSource, options);
  engine.registerHook('beforeUpdate', checkSource, options);
  const changed = (): void => {
    if (typeof engine.runAfterOpenUnitsCommit === 'function') engine.runAfterOpenUnitsCommit(() => service.searchTermsChanged());
    else service.searchTermsChanged();
  };
  for (const event of ['afterInsert', 'afterUpdate', 'afterDelete']) engine.registerHook(event, changed, options);
  return true;
}
