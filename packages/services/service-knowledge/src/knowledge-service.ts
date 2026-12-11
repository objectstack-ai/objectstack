// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import type {
  AdapterContext,
  AdapterScopeTerm,
  IDataEngine,
  IKnowledgeAdapter,
  IKnowledgeService,
  IPubSub,
  KnowledgeReindexOptions,
  KnowledgeReindexResult,
  KnowledgeSearchOptions,
} from '@objectstack/spec/contracts';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import type { KnowledgeDocument, KnowledgeHit, KnowledgeSource, ObjectKnowledgeSource } from '@objectstack/spec/ai';
import type { TenancyPosture } from '@objectstack/spec/security';
import { type KnowledgeTools, createKnowledgeTools } from './knowledge-tools.js';
import { KnowledgeSearchTerms } from './knowledge-search-terms.js';
import type { AffinityCallerFacts } from './knowledge-affinity.js';
import {
  type KnowledgeSourceEntry,
  type KnowledgeSourceHolder,
  KnowledgeSourceRegistry,
} from './knowledge-source-registry.js';
import type { KnowledgeAdmissionDeps } from './knowledge-source-admission.js';
import type { SearchScopeEntry } from './knowledge-search-scope.js';
import type { KnowledgeRetrievalReading } from './knowledge-retrieval-mode.js';
import type {
  KnowledgeBuildFence,
  KnowledgeBuildProgress,
  KnowledgeBuildRecord,
  KnowledgeBuildTrigger,
  KnowledgeIndexReading,
  KnowledgeReconcileEntry,
  KnowledgeReconcileReport,
  KnowledgeReconcileRequest,
} from './knowledge-build.js';
import type {
  KnowledgeStoredBuild,
  KnowledgeStoredBuildCounts,
  KnowledgeSyncBacklog,
  KnowledgeSyncFailures,
  KnowledgeSyncStateIdentity,
} from './knowledge-sync-state.js';
import { KnowledgeSyncBacklogCounter } from './knowledge-sync-backlog.js';
import type {
  KnowledgeRecordSyncBatchItem,
  KnowledgeRecordSyncBatchResult,
  KnowledgeRecordSyncMessage,
  KnowledgeRecordSyncOutcome,
  KnowledgeRecordSyncReason,
} from './knowledge-record-sync-queue.js';
import type {
  AdmittedSource,
  DurableBuild,
  IndexPlan,
  KnowledgeHeldReading,
  KnowledgeRecordSyncQueueView,
  KnowledgeSearchRefusal,
  KnowledgeSearchReport,
  KnowledgeServiceOptions,
  KnowledgeSourceDescription,
  RecordSyncGroup,
  SearchTarget,
  UnprovenEnd,
} from './knowledge-service-top-level.js';
import { knowledgeServiceHost } from './knowledge-service-host.js';
import * as KnowledgeSourcesFacet from './knowledge-service-sources.js';
import * as KnowledgeIndexingFacet from './knowledge-service-indexing.js';
import * as KnowledgeRecordSyncFacet from './knowledge-service-record-sync.js';
import * as KnowledgeSearchFacet from './knowledge-service-search.js';
import * as KnowledgeAdmissionFacet from './knowledge-service-admission.js';
import { previewTerms, type KnowledgeTermPreview, type KnowledgeTermPreviewOptions } from './knowledge-term-preview.js';

// [#38660] Every top-level declaration this module held beside the class lives in
// `knowledge-service-top-level.ts`; what it exported is still exported from here, under the same names.
export {
  heldSourcesError,
  heldSourcesText,
  REINDEX_PAGE_SIZE,
  MAX_REINDEX_FAILURES,
  objectSourcesFor,
  LIST_DOCUMENTS_PAGE_SIZE,
  SEARCH_FIRST_ROUND_FACTOR,
  SEARCH_REFILL_FACTOR,
  SEARCH_FRESHNESS_ROUNDS,
  purgeDocuments,
  DOC_HASH_VERSION,
  computeDocHash,
  documentIdFor,
  recordToDocument,
} from './knowledge-service-top-level.js';
export type {
  KnowledgeLogger,
  KnowledgeHeldReading,
  KnowledgeServiceOptions,
  KnowledgeSourceDescription,
  KnowledgeSearchRefusal,
  KnowledgeSearchReport,
  KnowledgeRecordSyncQueueView,
  PurgeDocumentsInput,
  PurgeDocumentsOutcome,
} from './knowledge-service-top-level.js';

/**
 * `KnowledgeService` — production `IKnowledgeService` implementation.
 *
 * Responsibilities (the parts the framework owns):
 * - Routes search / index calls to the right `IKnowledgeAdapter`.
 * - Re-checks every hit's `sourceRecordId` against the caller's
 *   `ExecutionContext` so row-level security is preserved end-to-end.
 * - Searches a source for a caller only when the caller's exposure
 *   decision serves its object and every field it serves is one the caller
 *   may query (`knowledge-source-admission.ts`), so field-level security and
 *   the object's API exposure hold for passages too.
 * - Walks ObjectQL when reindexing a source.
 * - Holds the registry of sources, one per `(package, name)`
 *   (`knowledge-source-registry.ts`): every by-name member reads a caller's
 *   `sourceId` by the one rule (a source's face, else a bare name resolved by
 *   ADR-0150 D3), and every answer names a source by its face.
 *
 * No member pushes a document: an index holds what the service assembled from
 * the records of a source's object, and nothing else (ADR-0161 K1).
 *
 * Non-responsibilities (the parts plugins own):
 * - Chunking, embedding, vector storage, hybrid retrieval, rerank.
 */
export class KnowledgeService implements IKnowledgeService {
  private readonly adapters = new Map<string, IKnowledgeAdapter>();
  private readonly registry = new KnowledgeSourceRegistry();
  private readonly defaultTopK: number;
  /** Adapters whose answer the scope check has already dropped a hit from — reported once each ({@link searchRound}). */
  private readonly scopeIgnoredReported = new Set<string>();
  /** `${source id}\u0000${object}` pairs a scope entry did not reach for two or more parent links — reported once each. */
  private readonly scopeAmbiguousReported = new Set<string>();
  /**
   * The tail of each document's record-sync chain, keyed by document id
   * (the source's index key, `:`, the record id) — see {@link serializeRecordSync}. A key
   * lives only while a sync for it is pending.
   */
  private readonly recordSyncTails = new Map<string, Promise<void>>();
  /** [#38413] The last waiting-count reading of the record-sync queue ({@link recordSyncWaiting}). */
  private recordSyncBacklog: { at: number; waiting: number | undefined } | undefined;
  /**
   * [#38413] Per source (index key): the backlog reconcile running for it, and
   * when the next may be scheduled ({@link considerBacklogReconcile}).
   */
  private readonly backlogReconciles = new Map<string, { running: boolean; notBefore: number; failures: number }>();
  /** [#38413] Per source (index key): its counted rows and when they were counted ({@link sourceRowCount}). */
  private readonly sourceRows = new Map<string, { at: number; rows: number | undefined }>();
  /**
   * The tail of each source's reindex chain, keyed by its index key — see
   * {@link reindexSource}. A key lives only while a walk of it is pending.
   */
  private readonly reindexTails = new Map<string, Promise<void>>();
  /** Sources whose `where` the no-engine sync path has already reported it cannot enforce. */
  private readonly whereUnenforceableReported = new Set<string>();
  /**
   * Documents a record-level search found stale and handed to a background
   * repair ({@link repairStale}): one repair per document until a later
   * search finds its hash matching, which clears the entry.
   */
  private readonly freshnessRepairs = new Set<string>();
  /** The last build of each source on this node (`knowledge-build.ts`), by index key. */
  private readonly builds = new Map<string, KnowledgeBuildRecord>();
  /** The durable id of the build each source runs on this node now ({@link rebuildOf}), by index key. */
  private readonly runningBuildIds = new Map<string, string>();
  /** Sources whose sync-state row this node has written once at least ({@link recordSources}), by index key. */
  private readonly syncStateRecorded = new Set<string>();
  /** Set once a sync-state write failed: said once, at `error` ({@link syncStateWriteFailed}). */
  private syncStateWriteReported = false;
  /**
   * [#38489] This node's side of each source's record-sync backlog, written
   * to its sync-state row (`knowledge-sync-backlog.ts`).
   */
  private readonly syncBacklog = new KnowledgeSyncBacklogCounter(
    () => this.options.syncState,
    (what, err) => this.syncStateWriteFailed(what, err),
  );
  /**
   * The record-sync queue's dead letters and pending count, while syncs run
   * through it ({@link useRecordSyncQueue}); `undefined` while they run inline.
   */
  private recordSyncQueueView: KnowledgeRecordSyncQueueView | undefined;
  /** Set by {@link stopBuilds}: the boot pass and the reconcile start no further build. */
  private buildsStopped = false;
  /** Sources the reconcile has said, once, it cannot walk because their store lists no documents (by index key). */
  private readonly reconcileUnlistedReported = new Set<string>();
  /** The reconcile each predicate write asked for, pending its quiet period ({@link requestReconcile}), by index key. */
  private readonly pendingReconciles = new Map<string, { timer: ReturnType<typeof setTimeout>; firstAt: number }>();
  /** The tail of the reconcile passes on this node: one pass runs at a time ({@link reconcileSources}). */
  private reconcileTail: Promise<void> = Promise.resolve();
  /** Told after the set of registered sources changed ({@link onSourcesChanged}). */
  private readonly sourceListeners = new Set<() => void>();
  /**
   * Where record syncs are published while they run through the queue
   * ({@link routeRecordSyncs}); `undefined` while they run inline.
   */
  private recordSyncPublisher: ((message: KnowledgeRecordSyncMessage) => Promise<unknown>) | undefined;

  /**
   * [ADR-0161 K8, the dated note on item 12] Set when the service the runtime
   * composed is not enabled at this boot ({@link settleEnablement}); `undefined`
   * while it serves, and always on a service a host mounted itself.
   */
  private held: KnowledgeHeldReading | undefined;
  /**
   * `true` from construction until the boot's reading settles a service the
   * runtime composed ({@link KnowledgeServiceOptions.enabledByConfiguration});
   * always `false` on a service a host mounted itself.
   */
  private enablementPending: boolean;
  /**
   * [#38479] The record syncs that arrived while {@link enablementPending}:
   * each waits here, calling no store, until {@link settleEnablement} reads
   * the boot. Held ⇒ each then completes without a sync; enabled ⇒ each runs.
   * Woken `true` by the reading, `false` by {@link stopBuilds} (the service
   * stopped first): then each completes without a sync.
   */
  private readonly enablementWaiters: Array<(proceed: boolean) => void> = [];

  /**
   * The keyword terms each search hands its adapters, cut once with the
   * kernel's segmenter and the administrator's search words
   * (`knowledge-search-terms.ts`; ADR-0161, the dated note of 2026-12-05 under K8).
   */
  private readonly searchTerms: KnowledgeSearchTerms;

  constructor(private readonly options: KnowledgeServiceOptions = {}) {
    this.defaultTopK = options.defaultTopK ?? 10;
    this.enablementPending = options.enabledByConfiguration === true;
    this.searchTerms = new KnowledgeSearchTerms({
      engine: options.dataEngine,
      resolveSegmenter: options.resolveSegmenter,
      logger: options.logger,
      sourceFaces: () => this.describeSources().map((d) => d.id),
    });
  }

  // ── Search words (`sys_search_term`) ─────────────────────────────

  /** A search word was written on this replica: the next search reads them again, here and on the peers. */
  searchTermsChanged(): void {
    this.searchTerms.changed();
  }

  /**
   * Lane 6 of `MetadataClusterBridgePlugin`: hear the peers' search-word
   * writes on `search-term.changed`, and tell them of this replica's.
   */
  attachSearchTermChangePubSub(pubsub: IPubSub, nodeId: string): () => void {
    return this.searchTerms.attach(pubsub, nodeId);
  }

  /** After a cluster outage: the search words are read again. */
  resyncSearchTermChangePubSub(): void {
    this.searchTerms.resync();
  }

  /**
   * The administrator's term preview (objectstack#38710 step 3): `question`'s terms, stop words and per-term
   * passage counts in `options.source`, NOT filtered by record permissions, so only a system or
   * `manage_platform_settings` caller is answered. `knowledge-term-preview.ts` holds the body and its contract.
   */
  previewTerms(question: string, options: KnowledgeTermPreviewOptions = {}): Promise<KnowledgeTermPreview> {
    return previewTerms.call(knowledgeServiceHost.of(this), question, options);
  }

  // ── Enablement (ADR-0161 K8, the dated note on item 12) ──────────

  /**
   * Settle a service the runtime composed, once per boot, at
   * `kernel:bootstrapped` (`KnowledgeServicePlugin`): `undefined` when the
   * boot found an embedder and the deployment's store, so the service serves
   * from now on, as a service a host mounts always does; else the reading of
   * what is missing, and every source is held for the rest of this process.
   *
   * Held — mounted is not enabled. The sources stay
   * registered and are listed to administrators ({@link describeSources}),
   * and no member calls a store for them: no build (boot, reload, reconcile or
   * an operator's), no record sync, no index drop. {@link knowledgeTools}
   * hands out no definition, so no transport registers `search_knowledge`;
   * {@link search} and {@link searchWithRefusals} answer the coded refusal
   * that names the remedy ({@link heldSourcesError}), never an empty answer.
   * The state is the whole service's, whichever store a source names (the
   * note's point 2). Called once, by `KnowledgeServicePlugin`; a later boot
   * reads the state again.
   *
   * [#38479] Until this reading, a record sync calls no store: one that
   * arrives first (a seed, a package's sample data) waits for it, and then
   * completes without a sync when held, or runs when enabled. The queue's
   * worker awaits the reading; an inline sync is deferred past it, so the
   * write is not held up.
   */
  settleEnablement(held: KnowledgeHeldReading | undefined): void {
    return KnowledgeSourcesFacet.settleEnablement.call(knowledgeServiceHost.of(this), held);
  }

  /** {@link settleEnablement}'s reading while the sources are held, else `undefined`. */
  heldReading(): KnowledgeHeldReading | undefined {
    return this.held;
  }

  // ── Adapter registry ──────────────────────────────────────────────

  registerAdapter(id: string, adapter: IKnowledgeAdapter): void {
    return KnowledgeSourcesFacet.registerAdapter.call(knowledgeServiceHost.of(this), id, adapter);
  }

  getAdapter(id: string): IKnowledgeAdapter {
    return KnowledgeSourcesFacet.getAdapter.call(knowledgeServiceHost.of(this), id);
  }

  /**
   * The id of the adapter `source` binds to, read now (ADR-0161 K4 ◆):
   *
   * 1. the `adapter` the source names — mounted or not: a named adapter that
   *    is not mounted is {@link getAdapter}'s refusal;
   * 2. else the deployment's adapter ({@link KnowledgeServiceOptions.deploymentAdapter}),
   *    while an adapter of that id is registered;
   * 3. else the only adapter registered.
   *
   * With none registered, throws `503 SERVICE_UNAVAILABLE`; with several and
   * none the deployment's, `400 VALIDATION_ERROR` naming them, as the source's
   * registration is refused ({@link refuseUnplacedSource}). Never cached:
   * adapters register in their plugins' `start()`, after a source registered
   * in code at `init()`, so the answer is taken where it is used.
   */
  adapterIdFor(source: KnowledgeSource): string {
    return KnowledgeSourcesFacet.adapterIdFor.call(knowledgeServiceHost.of(this), source);
  }

  /** The adapter `source` binds to ({@link adapterIdFor}), registered; throws the coded refusal otherwise. */
  adapterFor(source: KnowledgeSource): IKnowledgeAdapter {
    return this.getAdapter(this.adapterIdFor(source));
  }

  /** {@link adapterIdFor}, or `undefined` where it refuses: for a log line or a status answer. */
  boundAdapterId(source: KnowledgeSource): string | undefined {
    return KnowledgeSourcesFacet.boundAdapterId.call(knowledgeServiceHost.of(this), source);
  }

  private refuseUnplacedSource(source: KnowledgeSource, door: string): void {
    return KnowledgeSourcesFacet.refuseUnplacedSource.call(knowledgeServiceHost.of(this), source, door);
  }

  /**
   * Say once, at `error`, which registered sources name an adapter nothing
   * registered — the boot's reading, taken by the plugin at
   * `kernel:bootstrapped`, once every plugin has started and registered its
   * store. Indexing and searching such a source answer the same refusal
   * ({@link getAdapter}); the boot itself goes on. Answers the sources named.
   */
  reportUnmountedAdapters(): string[] {
    return KnowledgeSourcesFacet.reportUnmountedAdapters.call(knowledgeServiceHost.of(this));
  }

  /**
   * Say once, at `error`, which registered sources declare a retrieval mode
   * (`source.retrieval.mode`) their mounted adapter does not run — the boot's
   * reading, taken beside {@link reportUnmountedAdapters} (#38692 phase 1a,
   * refusal point 3). Every search of such a source lists it in `refused`;
   * it is still indexed. Answers the sources named.
   */
  reportUnsupportedRetrieval(): string[] {
    return KnowledgeSourcesFacet.reportUnsupportedRetrieval.call(knowledgeServiceHost.of(this));
  }

  /**
   * `source`'s retrieval mode as the operator reads it: the mode it declares,
   * the one its searches run and where that came from, the modes its adapter
   * runs, and whether its searches are refused (`knowledge-retrieval-mode.ts`).
   * `undefined` while its adapter is not placed or not mounted. For a status
   * answer, never for a search's answer.
   */
  describeRetrieval(source: KnowledgeSource): KnowledgeRetrievalReading | undefined {
    return KnowledgeSourcesFacet.describeRetrieval.call(knowledgeServiceHost.of(this), source);
  }

  listAdapters(): string[] {
    return KnowledgeSourcesFacet.listAdapters.call(knowledgeServiceHost.of(this));
  }

  // ── Source registry ───────────────────────────────────────────────

  /**
   * The code door: register a source that belongs to no package. It takes the
   * one package-less slot of its name (`knowledge-source-registry.ts`).
   *
   * The source is parsed with `KnowledgeSourceSchema`, the schema every door
   * parses with, and no conversion is run: a registration that still writes a
   * retired key (`id`, `source.contentFields`, …), an unknown key, a `file` or
   * `http` kind or a `'*'` content member is refused `400 VALIDATION_ERROR`
   * with the schema's own prescription. A registration naming a package
   * (`_packageId`) is refused the same way: a package ships its source in its
   * `knowledgeSources` collection.
   *
   * Registering a name this door already registered replaces the earlier
   * registration, reported at `warn`. A name the metadata door holds in the
   * package-less slot is refused `409 RESOURCE_CONFLICT`, naming both doors.
   */
  registerSource(source: KnowledgeSource): void {
    return KnowledgeSourcesFacet.registerSource.call(knowledgeServiceHost.of(this), source);
  }

  /**
   * The metadata door: register the source of one published `knowledge_source`
   * item, already parsed ({@link parseKnowledgeSource}), for its holder. An
   * item that reloads replaces its own earlier version; a package-less item
   * under a name the code door holds is refused `409 RESOURCE_CONFLICT`,
   * naming both doors. Called by `KnowledgeServicePlugin`'s loader, never by a
   * caller holding `IKnowledgeService`.
   */
  registerMetadataSource(source: KnowledgeSource, holder?: KnowledgeSourceHolder): KnowledgeSourceEntry {
    return KnowledgeSourcesFacet.registerMetadataSource.call(knowledgeServiceHost.of(this), source, holder);
  }

  /** The sources that arrived through the metadata door, for the loader that owns them. */
  metadataSources(): KnowledgeSourceEntry[] {
    return KnowledgeSourcesFacet.metadataSources.call(knowledgeServiceHost.of(this));
  }

  /**
   * Be told after a source is registered, replaced or removed, through either
   * door. The lifecycle reap guard's object set follows the sources through
   * it (ADR-0161 K3, item 2). A listener that throws is reported at `warn` and
   * does not stop the others. Answers the unsubscribe.
   */
  onSourcesChanged(listener: () => void): () => void {
    return KnowledgeSourcesFacet.onSourcesChanged.call(knowledgeServiceHost.of(this), listener);
  }

  private sourcesChanged(): void {
    return KnowledgeSourcesFacet.sourcesChanged.call(knowledgeServiceHost.of(this));
  }

  /**
   * Remove a source the code door registered. The index it built stays with
   * its adapter. A source that is a metadata item is not this door's to
   * remove: refused `409 RESOURCE_CONFLICT`, naming the item to delete. A
   * `sourceId` that names no source is a no-op.
   */
  unregisterSource(sourceId: string): void {
    return KnowledgeSourcesFacet.unregisterSource.call(knowledgeServiceHost.of(this), sourceId);
  }

  /**
   * The metadata door's removal: unregister the source held under `key`, and
   * drop what its adapter holds for it (`IKnowledgeAdapter.dropSource`,
   * ADR-0161 K8 item 4). An adapter without `dropSource`, or one that is not
   * mounted, keeps what it holds, said once at `warn` naming the source; a
   * `dropSource` that throws is reported the same way. Never throws. Answers
   * the removed entry, or `undefined` when the key held none.
   */
  dropMetadataSource(key: string): Promise<KnowledgeSourceEntry | undefined> {
    return KnowledgeSourcesFacet.dropMetadataSource.call(knowledgeServiceHost.of(this), key);
  }

  private forget(entry: KnowledgeSourceEntry): void {
    return KnowledgeSourcesFacet.forget.call(knowledgeServiceHost.of(this), entry);
  }

  /** Every registered source, as its author wrote it (a package's source carries its `_packageId`). */
  listSources(): KnowledgeSource[] {
    return KnowledgeSourcesFacet.listSources.call(knowledgeServiceHost.of(this));
  }

  /**
   * Every registered source with how a caller names it: its face
   * (`NAMESPACE-NAME` for a package's source, the bare name otherwise) and
   * its holder. What `search_knowledge` lists and the operator's actions name.
   */
  describeSources(): KnowledgeSourceDescription[] {
    return KnowledgeSourcesFacet.describeSources.call(knowledgeServiceHost.of(this));
  }

  /**
   * Every registered source as its adapter is handed it: `name` is the
   * source's index key. For the callers that write to an index on a row's
   * behalf (the event sync, the lifecycle reap guard).
   */
  indexedSources(): KnowledgeSource[] {
    return this.handedSources();
  }

  /** The source `sourceId` names (a face, or a bare name by ADR-0150 D3), as its author wrote it. */
  getSource(sourceId: string): KnowledgeSource | undefined {
    return KnowledgeSourcesFacet.getSource.call(knowledgeServiceHost.of(this), sourceId);
  }

  /** {@link getSource}, with the source's face and holder. */
  describeSource(sourceId: string): KnowledgeSourceDescription | undefined {
    return KnowledgeSourcesFacet.describeSource.call(knowledgeServiceHost.of(this), sourceId);
  }

  private handed(key: string): KnowledgeSource | undefined {
    return KnowledgeSourcesFacet.handed.call(knowledgeServiceHost.of(this), key);
  }

  private handedSources(): KnowledgeSource[] {
    return KnowledgeSourcesFacet.handedSources.call(knowledgeServiceHost.of(this));
  }

  private adapterLabel(source: KnowledgeSource): string {
    return KnowledgeSourcesFacet.adapterLabel.call(knowledgeServiceHost.of(this), source);
  }

  /** How a log line or an answer names a handed source: its face. */
  private label(source: KnowledgeSource): string {
    return this.faceOfKey(source.name);
  }

  private faceOfKey(key: string): string {
    return KnowledgeSourcesFacet.faceOfKey.call(knowledgeServiceHost.of(this), key);
  }

  private planIndex(
    source: KnowledgeSource,
    adapter: IKnowledgeAdapter,
    chunkTarget?: () => Promise<number | undefined>,
  ): Promise<IndexPlan> {
    return KnowledgeIndexingFacet.planIndex.call(knowledgeServiceHost.of(this), source, adapter, chunkTarget);
  }

  private prepareDocuments(
    plan: IndexPlan,
    docs: KnowledgeDocument[],
  ): {
    ready: KnowledgeDocument[];
    failed: Array<{ documentId: string; reason: string; estimate: number; budget: number }>;
  } {
    return KnowledgeIndexingFacet.prepareDocuments(plan, docs);
  }

  private readChunkTarget(): Promise<number | undefined> {
    return KnowledgeIndexingFacet.readChunkTarget.call(knowledgeServiceHost.of(this));
  }

  // ── Reindex ───────────────────────────────────────────────────────

  /**
   * Walk a source's object and push its documents to the adapter.
   *
   * ## Paging
   *
   * The walk reads at most `REINDEX_PAGE_SIZE` (100) rows per `find`, in
   * `id` order, each page continuing after the last id of the one before
   * (`where AND id > cursor` — a keyset walk, so a page never re-reads or skips
   * a row the way an offset does when rows land meanwhile), and upserts each
   * page in its own adapter call before reading the next. Every `find` carries
   * a `limit`, and no `upsert` holds more than one page. Each row goes through
   * the same {@link recordToDocument} gate as the event sync.
   *
   * Only an EMPTY page ends the walk: a page may come back short of its
   * `limit` with rows still after it (an `afterFind` hook may drop rows).
   *
   * `opts.limit` caps the TOTAL number of rows the walk reads (the last page is
   * shortened to it; a fractional cap is floored, a negative or non-finite one
   * is refused with `ok: false`); `opts.dryRun` asks `count` under the
   * source's `where` instead of reading rows, and reports that count (capped
   * by `limit`).
   *
   * ## Failure
   *
   * A page whose read, document build or upsert fails ends the walk: the
   * result is `ok: false`, its `message` names the page (1-based) and the id
   * it continued after, and `discovered` / `indexed` count the pages done
   * before it. Pages already upserted stay in the index; nothing is rolled
   * back.
   *
   * ## What is serialized, and what is not
   *
   * Walks of one source run one after another in this process (a per-source
   * `chainAfter` chain): a second `reindexSource` of a source waits until the
   * first has finished, so the two walks' pages never interleave. Walks of
   * different sources run concurrently.
   *
   * Record events do NOT wait for a walk: the record sync has its own
   * per-document chain. A row updated or deleted between a page's read and
   * that page's upsert is written back from the older read — a deleted row's
   * document then stays in the index as a ghost until the next complete walk
   * purges it (below), or the row's next event repairs it.
   *
   * ## Skip and purge (ADR-0161 K8, items 1–2)
   *
   * When the adapter implements `listDocuments`, the walk first lists what the
   * adapter holds for the source (document id → stored `docHash`). A row whose
   * document's computed `docHash` equals the listed one is not upserted again
   * (`skipped`); every other document is (`indexed`).
   *
   * After a COMPLETE walk — no `limit`, no `dryRun`, every page done — the
   * documents listed before the walk that the walk did not see are purge
   * candidates, handed to {@link purgeDocuments}: each is confirmed by the
   * same re-read the event sync makes (`where` AND id) and deleted only when
   * that re-read finds no row, so a row created or restored meanwhile keeps its
   * document. A document written during the walk was not listed, and so is
   * never a candidate. `purged` counts the deletions.
   *
   * `purged` is `null` when no purge ran: a walk with a `limit` or a `dryRun`,
   * a failed walk, a source with `refresh.onRecordChange: false` (an external
   * indexer owns its index), or an adapter without `listDocuments` — which
   * also skips nothing, the walk otherwise as before. A listing that fails
   * skips and purges nothing either; the result's `message` says so.
   *
   * ## The build (ADR-0161 K7, rule 3; K8, item 8)
   *
   * Every adapter call of the walk carries the index fingerprint and recipe
   * hash ({@link planIndex}), computed once per walk. A COMPLETE walk is a
   * build: before it the service calls the adapter's `beginBuild`, and after
   * the walk and its purge it calls `completeBuild` once, so the adapter
   * records what it now holds. A walk with a `limit` or a `dryRun` is not a
   * build and makes neither call. `beginBuild` refusing stops the walk before
   * any write (`ok: false`, its message carried). A walk that fails, a purge
   * that stops, or a listing that failed (the purge could not run, so stale
   * documents may remain) is not completed: the adapter keeps what it held,
   * and the next complete walk builds again.
   */
  reindexSource(
    sourceId: string,
    opts?: KnowledgeReindexOptions,
  ): Promise<KnowledgeReindexResult> {
    return KnowledgeIndexingFacet.reindexSource.call(knowledgeServiceHost.of(this), sourceId, opts);
  }

  private reindexWith(
    source: KnowledgeSource,
    opts: KnowledgeReindexOptions,
    progress?: (step: KnowledgeBuildProgress) => void,
    fence?: KnowledgeBuildFence,
  ): Promise<KnowledgeReindexResult> {
    return KnowledgeIndexingFacet.reindexWith.call(knowledgeServiceHost.of(this), source, opts, progress, fence);
  }

  private walkObjectSource(
    source: KnowledgeSource,
    objSource: ObjectKnowledgeSource,
    adapter: IKnowledgeAdapter,
    engine: IDataEngine,
    opts: KnowledgeReindexOptions,
    progress?: (step: KnowledgeBuildProgress) => void,
    fence?: KnowledgeBuildFence,
  ): Promise<KnowledgeReindexResult> {
    return KnowledgeIndexingFacet.walkObjectSource.call(
      knowledgeServiceHost.of(this),
      source,
      objSource,
      adapter,
      engine,
      opts,
      progress,
      fence,
    );
  }

  private completeBuild(
    source: KnowledgeSource,
    adapter: IKnowledgeAdapter,
    ctx: AdapterContext,
    done: KnowledgeReindexResult,
    fence?: KnowledgeBuildFence,
  ): Promise<KnowledgeReindexResult> {
    return KnowledgeIndexingFacet.completeBuild.call(knowledgeServiceHost.of(this), source, adapter, ctx, done, fence);
  }

  // ── The first build and the operator's rebuild (ADR-0161 K7) ──────

  /**
   * What `sourceId`'s adapter holds, against what the service expects of it
   * now, and whether a complete build is due (ADR-0161 K7, "What starts a
   * rebuild"; the states are {@link KnowledgeIndexReading}'s). Reads the
   * adapter's `indexStatus` against the fingerprint and recipe hash
   * {@link planIndex} computes; an adapter without it is asked for one entry
   * of `listDocuments`. Never throws for a registered source: a failed read
   * is the `unreadable` state. Writes nothing.
   */
  async readIndexState(sourceId: string): Promise<KnowledgeIndexReading> {
    return this.readIndexStateOf(this.requireEntry(sourceId));
  }

  private readIndexStateOf(entry: KnowledgeSourceEntry): Promise<KnowledgeIndexReading> {
    return KnowledgeIndexingFacet.readIndexStateOf.call(knowledgeServiceHost.of(this), entry);
  }

  /** The last build of `sourceId` on this node, or `undefined` when it ran none. */
  buildRecord(sourceId: string): KnowledgeBuildRecord | undefined {
    return KnowledgeIndexingFacet.buildRecord.call(knowledgeServiceHost.of(this), sourceId);
  }

  /**
   * Build `sourceId` once, completely, under the cluster lock
   * (`knowledge-build.ts`), and answer the build's record.
   *
   * - A build of the source already running on this node is not doubled: its
   *   record is answered.
   * - The lock held by another node, or not answering, starts nothing
   *   (`not-run`).
   * - A `boot` or `reload` build re-reads the adapter once it holds the lock
   *   and builds only when a build is still due; an `operator` or `reconcile`
   *   build always walks (the reconcile's walk is what keeps a current index
   *   correct: it skips what is unchanged and purges what is stale).
   * - The walk is {@link reindexSource} with no `limit` and no `dryRun`: a
   *   complete build, with `beginBuild` and `completeBuild`.
   * - The walk runs under the build's fence (`knowledge-build.ts`): a lost
   *   lease stops it before its next page (`lease-lost`), and a build that
   *   finishes no page for {@link BUILD_STALL_LIMIT_MS} is cancelled
   *   (`timed-out`); either way the lease is released and nothing is purged
   *   or completed. The completion is not bounded: once it has begun the
   *   build waits for it, so a switch that began before the bound passed
   *   still commits, and the record reads `done` or `failed`.
   *
   * Progress is logged at `info` when the build starts (with what it costs),
   * at most every {@link BUILD_PROGRESS_LOG_INTERVAL_MS} while it walks, and
   * when it ends; a build that does not finish is logged at `warn` — nothing
   * claims it finished, the adapter keeps what it held and the next build
   * starts again. Never rejects for a registered source; throws for an
   * unknown one, as {@link reindexSource} does.
   */
  rebuildSource(
    sourceId: string,
    opts: { trigger: KnowledgeBuildTrigger; onStarted?: (record: KnowledgeBuildRecord) => void },
  ): Promise<KnowledgeBuildRecord> {
    return KnowledgeIndexingFacet.rebuildSource.call(knowledgeServiceHost.of(this), sourceId, opts);
  }

  private rebuildOf(
    entry: KnowledgeSourceEntry,
    opts: { trigger: KnowledgeBuildTrigger; onStarted?: (record: KnowledgeBuildRecord) => void },
  ): Promise<KnowledgeBuildRecord> {
    return KnowledgeIndexingFacet.rebuildOf.call(knowledgeServiceHost.of(this), entry, opts);
  }

  private buildUnderLease(
    entry: KnowledgeSourceEntry,
    opts: { trigger: KnowledgeBuildTrigger; onStarted?: (record: KnowledgeBuildRecord) => void },
    durable: DurableBuild,
  ): Promise<KnowledgeBuildRecord> {
    return KnowledgeIndexingFacet.buildUnderLease.call(knowledgeServiceHost.of(this), entry, opts, durable);
  }

  // ── The durable sync state (`knowledge-sync-state.ts`) ────────────

  private syncStateIdentity(entry: KnowledgeSourceEntry): KnowledgeSyncStateIdentity {
    return KnowledgeIndexingFacet.syncStateIdentity.call(knowledgeServiceHost.of(this), entry);
  }

  private syncStateWriteFailed(what: string, err: unknown): void {
    return KnowledgeIndexingFacet.syncStateWriteFailed.call(knowledgeServiceHost.of(this), what, err);
  }

  private storedCounts(record: KnowledgeBuildRecord): KnowledgeStoredBuildCounts {
    return KnowledgeIndexingFacet.storedCounts(record);
  }

  private recordBuildStart(entry: KnowledgeSourceEntry, record: KnowledgeBuildRecord, durable: DurableBuild): Promise<void> {
    return KnowledgeIndexingFacet.recordBuildStart.call(knowledgeServiceHost.of(this), entry, record, durable);
  }

  private recordBuildProgress(entry: KnowledgeSourceEntry, record: KnowledgeBuildRecord, durable: DurableBuild): void {
    return KnowledgeIndexingFacet.recordBuildProgress.call(knowledgeServiceHost.of(this), entry, record, durable);
  }

  private recordBuildEnd(entry: KnowledgeSourceEntry, record: KnowledgeBuildRecord, durable: DurableBuild): void {
    return KnowledgeIndexingFacet.recordBuildEnd.call(knowledgeServiceHost.of(this), entry, record, durable);
  }

  private closeStaleBuild(entry: KnowledgeSourceEntry): Promise<boolean> {
    return KnowledgeIndexingFacet.closeStaleBuild.call(knowledgeServiceHost.of(this), entry);
  }

  /**
   * Close every build a node that stopped left `running` in the record, as
   * `interrupted`: the boot's half of "a build left running is closed by the
   * next boot or the next lease holder". A source is closed only while its
   * build lease is free (taken here with no wait, and released at once), so a
   * build another node is running now is left alone; a composition with no
   * cluster service is one node, and every such build is this node's
   * previous process's. A row whose source is not registered here is closed
   * too: no node builds it. Answers how many were closed; never throws.
   */
  closeInterruptedBuilds(): Promise<number> {
    return KnowledgeIndexingFacet.closeInterruptedBuilds.call(knowledgeServiceHost.of(this));
  }

  /**
   * Write a sync-state row for each registered source that has none yet, so
   * Setup lists every source, built or not. Rows this node has written are
   * not asked again. Never throws.
   */
  recordSources(): Promise<void> {
    return KnowledgeRecordSyncFacet.recordSources.call(knowledgeServiceHost.of(this));
  }

  /** Whether each source's sync state is the durable record (`syncState` is wired), the same on every node. */
  hasDurableSyncState(): boolean {
    return KnowledgeRecordSyncFacet.hasDurableSyncState.call(knowledgeServiceHost.of(this));
  }

  /**
   * One source's sync state: its last build, its failed syncs and [#38489]
   * its backlog (the record syncs published and not yet settled), from the
   * durable record when one is wired, the same on every node. With none,
   * the last build this node ran, no failures and no backlog. Throws when
   * the record cannot be read, and for an unknown source.
   */
  syncStateOf(
    sourceId: string,
  ): Promise<{ build: KnowledgeStoredBuild | null; failures: KnowledgeSyncFailures; backlog: KnowledgeSyncBacklog }> {
    return KnowledgeRecordSyncFacet.syncStateOf.call(knowledgeServiceHost.of(this), sourceId);
  }

  /**
   * The record-sync messages waiting on the queue (`getQueueSize`): every
   * source's together, read live. `undefined` while syncs run inline, or the
   * queue cannot count. Throws what the queue throws.
   */
  pendingRecordSyncs(): Promise<number | undefined> {
    return KnowledgeRecordSyncFacet.pendingRecordSyncs.call(knowledgeServiceHost.of(this));
  }

  /**
   * Give the service the record-sync queue's dead letters and pending count
   * (`KnowledgeServicePlugin`, where it routes syncs through the queue):
   * {@link pendingRecordSyncs} reads it, and a completed reconcile removes the
   * dead letters it repaired. `undefined` drops it.
   */
  useRecordSyncQueue(view: KnowledgeRecordSyncQueueView | undefined): void {
    this.recordSyncQueueView = view;
  }

  /**
   * Count one record sync that spent its last attempt and is now a dead
   * letter (the worker calls it once per message, on its last attempt, never
   * per attempt): the source's failure count rises by one, with the time and
   * the platform's sentence for it ({@link syncFailureText}, never the
   * error's own text). The first failure of a source that had none asks for a
   * reconcile of it, through the request a predicate write makes, so an
   * outage heals without waiting for the daily run; later ones ask nothing.
   * A message whose source is gone counts nothing. [#38489] The dead letter
   * is settled: it leaves its source's backlog (`publishedAt`, when the queue
   * says it was published, as {@link processRecordSync} takes it). Never
   * rejects.
   */
  recordSyncFailure(
    data: unknown,
    err: unknown,
    attempts: { attempt: number; maxAttempts: number },
    publishedAt?: number,
  ): Promise<void> {
    return KnowledgeRecordSyncFacet.recordSyncFailure.call(knowledgeServiceHost.of(this), data, err, attempts, publishedAt);
  }

  /**
   * [#38489] Write every record-sync backlog count this node holds now
   * (otherwise written within `SYNC_BACKLOG_FLUSH_MS`). Never rejects.
   */
  flushSyncBacklog(): Promise<void> {
    return this.syncBacklog.flush();
  }

  private requestSourceReconcile(entry: KnowledgeSourceEntry): void {
    return KnowledgeRecordSyncFacet.requestSourceReconcile.call(knowledgeServiceHost.of(this), entry);
  }

  private clearRepairedFailures(entry: KnowledgeSourceEntry, walkStartedAt: string): Promise<void> {
    return KnowledgeRecordSyncFacet.clearRepairedFailures.call(knowledgeServiceHost.of(this), entry, walkStartedAt);
  }

  private deadLettersOf(key: string, view: KnowledgeRecordSyncQueueView): Promise<Array<{ id: string; at: number }>> {
    return KnowledgeRecordSyncFacet.deadLettersOf(key, view);
  }

  /**
   * The boot's first-build pass (ADR-0161 K7, "What starts a rebuild"): read
   * every registered source's index ({@link readIndexState}) and build, one
   * source at a time, each one a build is due for ({@link rebuildSource},
   * trigger `boot`). A source with `refresh.onRecordChange: false` is left
   * alone — an external indexer owns its index — and so is one whose state
   * builds nothing; a state that cannot be read or seen is logged at `warn`,
   * once. A source whose adapter is not mounted is skipped without a line:
   * {@link reportUnmountedAdapters} names it at boot, so it is said once.
   * Resolves when the pass is done; never rejects. Run in the
   * background by `KnowledgeServicePlugin`, so the boot never waits for it.
   */
  buildSourcesAtBoot(): Promise<void> {
    return KnowledgeIndexingFacet.buildSourcesAtBoot.call(knowledgeServiceHost.of(this));
  }

  /**
   * Build the metadata item's source held under `key` when a build is due for
   * it — what the boot pass does for each source, done for one: the loader
   * calls it when a `knowledge_source` item is added or changed while the
   * process runs (ADR-0161 K7, "What starts a rebuild": a source reload).
   * Never rejects; a key that holds no source is a no-op.
   */
  buildReloadedSource(key: string): Promise<void> {
    return KnowledgeIndexingFacet.buildReloadedSource.call(knowledgeServiceHost.of(this), key);
  }

  private buildIfDue(entry: KnowledgeSourceEntry, trigger: KnowledgeBuildTrigger): Promise<void> {
    return KnowledgeIndexingFacet.buildIfDue.call(knowledgeServiceHost.of(this), entry, trigger);
  }

  /**
   * Stop the boot pass and the reconcile from starting another build, and
   * drop every reconcile a predicate write asked for that has not started. A
   * build already walking runs to its end. A record sync still waiting for the
   * boot's enablement reading ({@link settleEnablement}) completes without a
   * sync.
   */
  stopBuilds(): void {
    return KnowledgeIndexingFacet.stopBuilds.call(knowledgeServiceHost.of(this));
  }

  // ── The reconcile (ADR-0161 K1, K3 item 3) ───────────────────────

  /**
   * Reconcile the registered sources: walk each one the reconcile covers,
   * completely, so its index ends equal to its source (ADR-0161 K1: "Events
   * keep an index fresh; a reconcile pass keeps it correct").
   *
   * The walk is the complete build ({@link rebuildSource}, trigger
   * `reconcile`): the same cluster lease and fence, the same skip of what the
   * store holds unchanged, the same purge of what it holds stale and the same
   * `completeBuild`. Nothing else walks or purges. So a reconcile writes the
   * documents of rows inserted or changed since the index last saw them (a
   * lost event, a sync that failed, a row changed while the embedder was
   * down), and removes those of rows deleted or moved out of `where` (a
   * predicate write, an insert that rolled back) — and embeds nothing for a
   * row whose document is unchanged.
   *
   * Which sources it walks: an `object` source whose `refresh.onRecordChange`
   * is not `false` (an external indexer owns that index), with a data engine
   * bound, on an adapter that has `listDocuments`. An adapter without it can
   * neither skip nor purge, so a walk would re-embed every document and remove
   * nothing: the source is left alone, said once per source at `warn`, naming
   * the operator's rebuild.
   *
   * It is the third moment the service reads a source's index state
   * ({@link readIndexState}), beside the boot and a source reload: a source
   * whose state reads `nothing`, `new-fingerprint`, `recipe-changed` or
   * `no-recipe-hash` is built exactly as the boot pass would build it (a new
   * generation for a new fingerprint), so a split or embedder setting saved
   * while the server runs is picked up by the next reconcile. The build's
   * start line says what it costs, as every build's does.
   *
   * Sources are walked one after another, and one pass runs at a time on a
   * node (a second pass waits for the first). A build of the source another
   * node holds is `not-run` here, as for every build. `sources` names the
   * sources to consider (faces or bare names, as {@link rebuildSource} takes
   * them); a name that resolves to no source is skipped. Never rejects; the
   * report names every walk that did not finish.
   */
  reconcileSources(opts?: { sources?: string[] }): Promise<KnowledgeReconcileReport> {
    return KnowledgeIndexingFacet.reconcileSources.call(knowledgeServiceHost.of(this), opts);
  }

  private enqueueReconcile(select: () => KnowledgeSourceEntry[]): Promise<KnowledgeReconcileReport> {
    return KnowledgeIndexingFacet.enqueueReconcile.call(knowledgeServiceHost.of(this), select);
  }

  private reconcilePass(select: () => KnowledgeSourceEntry[]): Promise<KnowledgeReconcileReport> {
    return KnowledgeIndexingFacet.reconcilePass.call(knowledgeServiceHost.of(this), select);
  }

  private reconcileOf(entry: KnowledgeSourceEntry): Promise<KnowledgeReconcileEntry> {
    return KnowledgeIndexingFacet.reconcileOf.call(knowledgeServiceHost.of(this), entry);
  }

  private reconcileExclusion(entry: KnowledgeSourceEntry): { text: string; unlisted: boolean } | undefined {
    return KnowledgeIndexingFacet.reconcileExclusion.call(knowledgeServiceHost.of(this), entry);
  }

  /**
   * Ask for a reconcile of every source over `object` that the reconcile
   * covers ({@link reconcileSources}): what a predicate write (`multi: true`)
   * asks, since its aggregate event names no record. One request per source
   * however many predicate writes arrive: the reconcile starts once no further
   * request for the source arrived for {@link RECONCILE_QUIET_MS}, and at the
   * latest {@link RECONCILE_MAX_WAIT_MS} after the first one it gathers. A
   * reconcile that comes due while a build of the source is running waits one
   * more quiet period, so the walk it starts begins after the write. Answers
   * the sources asked for and those over the object no reconcile can repair
   * (no `listDocuments`, or no data engine); a source an external indexer
   * owns is in neither.
   */
  requestReconcile(object: string): KnowledgeReconcileRequest {
    return KnowledgeIndexingFacet.requestReconcile.call(knowledgeServiceHost.of(this), object);
  }

  private armReconcile(key: string, now: number): void {
    return KnowledgeIndexingFacet.armReconcile.call(knowledgeServiceHost.of(this), key, now);
  }

  private cancelPendingReconcile(key: string): void {
    return KnowledgeIndexingFacet.cancelPendingReconcile.call(knowledgeServiceHost.of(this), key);
  }

  // ── The `search_knowledge` AI tool (ADR-0149 D2) ──────────────────

  /**
   * The `search_knowledge` tool's one definition and executor, bound to this
   * service ({@link createKnowledgeTools}). The MCP door finds it here, by
   * structure, on the `knowledge` service the kernel holds, and registers the
   * tool only where a service carries it.
   */
  knowledgeTools(): KnowledgeTools {
    const tools = createKnowledgeTools(this);
    // [ADR-0161 K8, the dated note on item 12] Held, or not yet settled, the
    // service hands out no definition, so no transport registers one (K9
    // rule 1): an unknown state reads as absent. A transport that registers
    // its tools before the boot settles registers this one once it has
    // (`@objectstack/mcp`'s stdio host, at `kernel:listening`). The executor
    // stays: a call that reaches it while held is refused by
    // {@link searchWithRefusals}.
    return this.held || this.enablementPending ? { ...tools, definitions: [] } : tools;
  }

  // ── Permission-aware search ───────────────────────────────────────

  /**
   * Search every source the caller is admitted to, re-check each
   * hit as the caller ({@link applyPermissionFilter}), and answer the best
   * `topK` hits by score — passages, or records under `granularity: 'record'`.
   *
   * ## The record scope (`scope`, ADR-0161 K8, item 17)
   *
   * A scope is held to its bounds before anything else is done
   * ({@link readSearchScope}: a coded refusal past them), then turned into the
   * terms of each admitted source ({@link sourcesInScope}). A source no entry
   * reaches is not searched, so an empty scope answers no hits and asks no
   * adapter. Each searched adapter is handed its source's terms, and every hit
   * it answers is checked against them, whatever the adapter did
   * ({@link searchRound}). The refill below counts the hits that passed both
   * that check and the re-check; whether a source may hold more is still judged
   * on how many hits its adapter answered.
   *
   * ## The refill after the permission filter
   *
   * The re-check runs AFTER ranking, so a caller who may read few of the
   * matching rows would be answered from what is left of `topK` ranked hits —
   * the fewer rows a caller may read, the closer to empty. So when the re-check
   * can remove hits (a caller who is not the system identity, with an engine to
   * re-check with), each source is asked for
   * `topK × SEARCH_FIRST_ROUND_FACTOR` hits. When the survivors name fewer
   * than `topK` records ({@link distinctGroups}: several passages of one
   * record count once),
   * the sources that answered as many hits as they were asked — the only ones
   * that may hold more — are asked once more, for
   * `topK × SEARCH_REFILL_FACTOR`; that round's hits replace the source's
   * first-round hits (a source that fails it keeps them). At most two rounds,
   * and each embeds the query once per source it asks. An adapter that caps
   * `topK` below what it was asked answers fewer than asked, so it is never
   * asked again.
   *
   * The system identity gets one round of `topK`. A caller the service cannot
   * re-check (no context, no engine) is served no source at all.
   *
   * ## Ranking only what the caller may read
   *
   * The refill is a cap: a caller whose readable rows all rank below
   * `topK × SEARCH_REFILL_FACTOR` would get none of them. So before the first
   * round, each source of a caller who is re-checked is narrowed to the records
   * that caller may read ({@link sourcesNarrowedToVisible}): when they number
   * no more than `SEARCH_VISIBLE_IDS_MAX`, their ids become the source's
   * `record` term — intersected with the caller's own scope, never added to
   * it — and the adapter ranks only those rows. More than that, a parent term
   * in the caller's scope, or a read that fails, and the source is searched as
   * above. The rounds, the refill and the re-check are the same either way.
   *
   * ## Records, not chunks (`granularity: 'record'`, `groupBy`)
   *
   * Several passages of one record would fill `topK` with one record, so
   * under record granularity every source — for every caller — is asked `topK × SEARCH_FIRST_ROUND_FACTOR` passages, and the
   * sources that answered all they were asked are refilled once, at
   * `topK × SEARCH_REFILL_FACTOR`, when the survivors name fewer than `topK`
   * groups. That refill is the cap: a search reads at most
   * `topK × SEARCH_REFILL_FACTOR` passages per source, and answers fewer than
   * `topK` records when fewer groups lie within it (logged at `debug`). The
   * answer is then one hit per group ({@link answerByRecord}): the best
   * passage of the record — or of the `groupBy` value — each checked against
   * the record as it reads now. A caller's hit carries the record's title as
   * the permission re-check read it; the system identity is not re-checked,
   * so its hits keep the indexed title.
   *
   * The answer is at most `topK` hits (`KnowledgeSearchOptions.topK`). How
   * many hits the re-check removed is logged at `debug`, never returned: the
   * count is an oracle on rows the caller may not read.
   *
   * ## A refused source is never an empty answer (ADR-0161 K7, rule 5)
   *
   * Each source is searched under the fingerprint the service expects of its
   * index ({@link planIndex}). An adapter whose index holds another — the
   * source needs a rebuild, or is being rebuilt — refuses with an ADR-0112
   * coded error, and so may any adapter for a reason it codes. An adapter
   * that throws without both an ADR-0112 `code` and `status` (an embedder
   * that cannot be reached, a timeout outside the store) is refused too, as
   * `SERVICE_UNAVAILABLE` (503) under a platform sentence naming the source;
   * its own message goes to the operator's `error` line only. No refused
   * source is answered as no hits: the sources that can be searched answer,
   * and when NONE can, the call is refused whole — this method throws a coded
   * error naming each refused source with its code, its own `code` and
   * `status` those of the first refusal in source order. When some answer,
   * the hits are theirs. A source that answers the first round and refuses the
   * refill is refused for the whole search, its first-round hits dropped: no
   * source is both answered and named as refused. A source refused with a
   * code is named with that code and the adapter's one-sentence message; the
   * adapter's `remedy`, operator text such as the SQL to run, goes to the
   * `warn` log with it and never to the caller. The
   * return type of `IKnowledgeService.search` has no place to name them, so a
   * caller that must name them to its own caller (the `search_knowledge` tool)
   * reads {@link searchWithRefusals}.
   */
  search(query: string, opts?: KnowledgeSearchOptions): Promise<KnowledgeHit[]> {
    return KnowledgeSearchFacet.search.call(knowledgeServiceHost.of(this), query, opts);
  }

  /**
   * {@link search}, answering the refused sources beside the hits: each
   * source whose adapter refused with an ADR-0112 coded error, with its code,
   * and each whose adapter threw without one, as `SERVICE_UNAVAILABLE` (503)
   * under a platform sentence. Throws a coded error when no source could be
   * searched and at least one refused (the call refused whole, ADR-0161 K7,
   * rule 5); the thrown error's `refused` lists them all.
   */
  searchWithRefusals(query: string, opts?: KnowledgeSearchOptions): Promise<KnowledgeSearchReport> {
    return KnowledgeSearchFacet.searchWithRefusals.call(knowledgeServiceHost.of(this), query, opts);
  }

  /** The refusals of a search, each source named by its face. */
  private facedRefusals(refused: KnowledgeSearchRefusal[]): KnowledgeSearchRefusal[] {
    return refused.map((r) => ({ ...r, sourceId: this.faceOfKey(r.sourceId) }));
  }

  private searchByKey(query: string, opts: KnowledgeSearchOptions): Promise<KnowledgeSearchReport> {
    return KnowledgeSearchFacet.searchByKey.call(knowledgeServiceHost.of(this), query, opts);
  }

  private sourcesGroupableBy<T extends { source: KnowledgeSource }>(sources: T[], groupBy: string): T[] {
    return (KnowledgeSearchFacet.sourcesGroupableBy<T>).call(knowledgeServiceHost.of(this), sources, groupBy);
  }

  private groupKeyOf(hit: KnowledgeHit, groupBy: string | undefined): string | undefined {
    return KnowledgeSearchFacet.groupKeyOf.call(knowledgeServiceHost.of(this), hit, groupBy);
  }

  private affinityOrderFor(
    kept: readonly KnowledgeHit[],
    ctx: ExecutionContext | undefined,
  ): Promise<(units: KnowledgeHit[]) => KnowledgeHit[]> {
    return KnowledgeSearchFacet.affinityOrderFor.call(knowledgeServiceHost.of(this), kept, ctx);
  }

  private affinityFactsOf(ctx: ExecutionContext, declaring: readonly KnowledgeSource[]): Promise<AffinityCallerFacts> {
    return KnowledgeSearchFacet.affinityFactsOf.call(knowledgeServiceHost.of(this), ctx, declaring);
  }


  private answerByRecord(
    hits: KnowledgeHit[],
    topK: number,
    groupOf: (hit: KnowledgeHit) => string | undefined,
    order?: (units: KnowledgeHit[]) => KnowledgeHit[],
  ): Promise<{ hits: KnowledgeHit[]; capped: boolean }> {
    return KnowledgeSearchFacet.answerByRecord.call(knowledgeServiceHost.of(this), hits, topK, groupOf, order);
  }

  private checkFreshness(hits: KnowledgeHit[], fresh: Set<string>, stale: Set<string>): Promise<void> {
    return KnowledgeSearchFacet.checkFreshness.call(knowledgeServiceHost.of(this), hits, fresh, stale);
  }

  private dropUnverifiedHits(hits: KnowledgeHit[], verified: ReadonlySet<string>): Promise<KnowledgeHit[]> {
    return KnowledgeSearchFacet.dropUnverifiedHits.call(knowledgeServiceHost.of(this), hits, verified);
  }

  private repairStale(source: KnowledgeSource, objSource: ObjectKnowledgeSource, recordId: string): void {
    return KnowledgeSearchFacet.repairStale.call(knowledgeServiceHost.of(this), source, objSource, recordId);
  }

  private planSearches(
    admitted: Array<AdmittedSource & { scope?: AdapterScopeTerm[] }>,
    refused: KnowledgeSearchRefusal[],
  ): Promise<SearchTarget[]> {
    return KnowledgeSearchFacet.planSearches.call(knowledgeServiceHost.of(this), admitted, refused);
  }

  private unprovenIndex(plan: IndexPlan): Promise<{ why: string; ends: UnprovenEnd } | undefined> {
    return KnowledgeSearchFacet.unprovenIndex(plan);
  }

  private searchRound(
    query: string,
    sources: SearchTarget[],
    ask: (source: KnowledgeSource) => number,
    filter: Record<string, unknown> | undefined,
    refused: KnowledgeSearchRefusal[],
  ): Promise<Map<string, { hits: KnowledgeHit[]; answered: number }>> {
    return KnowledgeSearchFacet.searchRound.call(knowledgeServiceHost.of(this), query, sources, ask, filter, refused);
  }

  private sourcesInScope<T extends { source: KnowledgeSource }>(
    sources: T[],
    scope: readonly SearchScopeEntry[],
  ): Array<T & { scope: AdapterScopeTerm[] }> {
    return (KnowledgeSearchFacet.sourcesInScope<T>).call(knowledgeServiceHost.of(this), sources, scope);
  }

  private sourcesNarrowedToVisible<T extends { source: KnowledgeSource; scope?: AdapterScopeTerm[] }>(
    sources: T[],
    ctx: ExecutionContext,
    engine: IDataEngine,
  ): Promise<T[]> {
    return (KnowledgeSearchFacet.sourcesNarrowedToVisible<T>).call(knowledgeServiceHost.of(this), sources, ctx, engine);
  }

  private readVisibleIds(
    objSource: ObjectKnowledgeSource,
    ctx: ExecutionContext,
    engine: IDataEngine,
  ): Promise<string[] | undefined> {
    return KnowledgeSearchFacet.readVisibleIds.call(knowledgeServiceHost.of(this), objSource, ctx, engine);
  }

  private checkScope(
    hits: KnowledgeHit[],
    terms: readonly AdapterScopeTerm[],
    source: KnowledgeSource,
    adapterId: string,
  ): KnowledgeHit[] {
    return KnowledgeSearchFacet.checkScope.call(knowledgeServiceHost.of(this), hits, terms, source, adapterId);
  }

  // ── Sync entrypoints (called by the host plugin's triggers and worker) ───

  /**
   * Run record syncs through a queue (ADR-0161 K1): from now on
   * {@link enqueueRecordSync} and the freshness repair publish one
   * {@link KnowledgeRecordSyncMessage} per source through `publish`, and the
   * host's worker hands each message to {@link processRecordSync}.
   * `undefined` returns to the inline sync. `KnowledgeServicePlugin` calls it
   * in `kernel:ready`, when the composed `queue` service is durable and a
   * data engine is bound (the worker re-reads the row, so it needs one).
   */
  routeRecordSyncs(publish: ((message: KnowledgeRecordSyncMessage) => Promise<unknown>) | undefined): void {
    this.recordSyncPublisher = publish;
  }

  /** Whether record syncs run through the queue ({@link routeRecordSyncs}). */
  get recordSyncQueued(): boolean {
    return KnowledgeRecordSyncFacet.recordSyncQueued.call(knowledgeServiceHost.of(this));
  }

  /**
   * A record of `object` was created, updated, restored or deleted: ask for
   * the sync of its document in every source that indexes `object` on record
   * change ({@link objectSourcesFor}) — one message per source, carrying the
   * source's index key, the object, the record id and the reason, never a
   * field value. Nothing is synced here: the worker re-reads the row when it
   * processes the message, so a create, an update and a delete ask for the
   * same thing (the document follows the row as it is then, or leaves the
   * index when no row matches).
   *
   * The messages are published once the unit of work open here commits, and
   * never when it rolls back (`runAfterOpenUnitsCommit` of the ObjectQL
   * engine): a trigger runs inside the write, before the write's own unit or
   * a caller's `transaction()` commits, so a message published at once could
   * be processed before the commit, and one for a write that rolls back would
   * be processed at all. With no unit open they are published at once,
   * outside every unit. Never awaited and never throws: a publish that fails
   * is reported at `error` (the save stands, its document is stale until the
   * record's next save, a search that finds it stale, or the reconcile).
   *
   * Requires {@link routeRecordSyncs}; inline, the triggers call
   * {@link handleRecordUpsert} / {@link handleRecordDelete} instead.
   */
  enqueueRecordSync(object: string, recordId: string | number, reason: KnowledgeRecordSyncReason = 'event'): void {
    return KnowledgeRecordSyncFacet.enqueueRecordSync.call(knowledgeServiceHost.of(this), object, recordId, reason);
  }

  private publishRecordSyncs(
    sources: KnowledgeSource[],
    object: string,
    recordId: string,
    reason: KnowledgeRecordSyncReason,
    onFailed?: () => void,
  ): void {
    return KnowledgeRecordSyncFacet.publishRecordSyncs.call(
      knowledgeServiceHost.of(this),
      sources,
      object,
      recordId,
      reason,
      onFailed,
    );
  }

  /**
   * The worker's body: sync the document one {@link KnowledgeRecordSyncMessage}
   * names. The source is resolved by its index key now, at processing time,
   * and the row re-read under the source's `where` as the system identity
   * ({@link handleRecordUpsert}, "What decides a document"): a row comes back →
   * its document is written; none → its document is deleted. Serialized with
   * every other sync of the same document in this process.
   *
   * A failure that a retry can change — the re-read, the split, the
   * embedding call, the store write — is THROWN, so the queue retries the
   * message on its backoff and, once its attempts are spent, keeps it as a
   * dead letter. Every other outcome completes the message and is answered
   * ({@link KnowledgeRecordSyncOutcome}). `publishedAt` is when the queue
   * says the message was published (epoch ms): a message that a finished
   * complete build which purged began after is answered `covered` without a
   * read ({@link coveredByBuild}).
   */
  processRecordSync(data: unknown, publishedAt?: number): Promise<KnowledgeRecordSyncOutcome> {
    return KnowledgeRecordSyncFacet.processRecordSync.call(knowledgeServiceHost.of(this), data, publishedAt);
  }

  private resolveRecordSync(
    data: unknown,
    publishedAt: number | undefined,
  ):
    | { outcome: KnowledgeRecordSyncOutcome }
    | { source: KnowledgeSource; message: KnowledgeRecordSyncMessage; engine: IDataEngine } {
    return KnowledgeRecordSyncFacet.resolveRecordSync.call(knowledgeServiceHost.of(this), data, publishedAt);
  }

  private coveredByBuild(key: string, publishedAt: number | undefined): boolean {
    return KnowledgeRecordSyncFacet.coveredByBuild.call(knowledgeServiceHost.of(this), key, publishedAt);
  }

  /**
   * [#38413] The worker's body where the queue consumes in batches
   * (`IQueueService.subscribeBatch`): answer one result per message, in
   * order ({@link KnowledgeRecordSyncBatchResult}). Each message is checked
   * as {@link processRecordSync} checks it; the rest are grouped by source
   * and object, and each group is synced at once — one re-read of its rows
   * (`where` AND id in the group), one split, one `upsert` (the embedder
   * splits it into its provider's requests) and one `delete` for the ids no
   * row matches, all under one index plan, so one fingerprint (ADR-0161 K7).
   * Several messages for one record sync it once. The group holds the
   * per-document chain of every record in it, so a sync of one of them on
   * the per-message path or another batch waits for it, as before.
   *
   * A group whose write fails is synced again record by record, so a record
   * that cannot be synced fails alone and its neighbours are written: its
   * message answers its own error, and the queue retries it and keeps it as a
   * dead letter once its attempts are spent.
   *
   * A source whose estimated backlog is large against its rows gets one
   * reconcile scheduled next to its syncs ({@link considerBacklogReconcile});
   * the batch never waits for it, and once it ends `done` the messages it
   * covers complete without a read. Never rejects.
   */
  processRecordSyncBatch(
    batch: readonly KnowledgeRecordSyncBatchItem[],
  ): Promise<KnowledgeRecordSyncBatchResult[]> {
    return KnowledgeRecordSyncFacet.processRecordSyncBatch.call(knowledgeServiceHost.of(this), batch);
  }

  private syncRecordGroup(group: RecordSyncGroup, results: KnowledgeRecordSyncBatchResult[]): Promise<void> {
    return KnowledgeRecordSyncFacet.syncRecordGroup.call(knowledgeServiceHost.of(this), group, results);
  }

  private recordSyncWaiting(): Promise<number | undefined> {
    return KnowledgeRecordSyncFacet.recordSyncWaiting.call(knowledgeServiceHost.of(this));
  }

  private sourceRowCount(key: string, objSource: ObjectKnowledgeSource, engine: IDataEngine): Promise<number | undefined> {
    return KnowledgeRecordSyncFacet.sourceRowCount.call(knowledgeServiceHost.of(this), key, objSource, engine);
  }

  private considerBacklogReconcile(group: RecordSyncGroup, batchLength: number): Promise<void> {
    return KnowledgeRecordSyncFacet.considerBacklogReconcile.call(knowledgeServiceHost.of(this), group, batchLength);
  }

  private syncRows(
    source: KnowledgeSource,
    adapter: IKnowledgeAdapter,
    object: string,
    recordIds: string[],
    engine: IDataEngine,
  ): Promise<void> {
    return KnowledgeRecordSyncFacet.syncRows.call(
      knowledgeServiceHost.of(this),
      source,
      adapter,
      object,
      recordIds,
      engine,
    );
  }

  /**
   * Apply an ObjectQL `data.record.created`, `data.record.updated` or
   * `data.record.restored` event to every source bound to the
   * matching object, inline. `record` is the event payload's `after`; its `id` names
   * the row. Failures are logged but never thrown — sync must not block writes.
   * The plugin calls this only where record syncs do not run through the
   * queue ({@link routeRecordSyncs}).
   *
   * ## What decides a document (ADR-0049: a declared key holds on every path)
   *
   * A source's `where` decides which rows it indexes, on the event path as on
   * the reindex walk. So with a data engine bound, each source RE-READS the row
   * under the system context — `find(object, { where: where AND id, limit: 1 })`
   * — and the database answers, not the payload:
   *
   * - a row comes back → the document is built from THAT row, through the same
   *   {@link recordToDocument} gate as the reindex walk: the fields the source
   *   lists and the record `title`, never a credential-class or `internal`
   *   field. A payload
   *   missing a field (a projected write result, a formula the write did not
   *   return) therefore cannot leave the document short;
   * - nothing comes back → the row does not match (a draft, or a row that
   *   stopped matching) and its document is deleted; deleting an absent
   *   document is a no-op.
   *
   * With NO data engine nothing can be re-read: a source without `where` keeps
   * building from `record`, and a source WITH `where` is skipped — its key
   * cannot be judged against a payload — reported once per source at `warn`.
   *
   * ## When this runs, measured against the engine
   *
   * Only on the inline path: a kernel whose `queue` service is not durable
   * (the kernel's own fallback queue), or a service with no data engine.
   * There the realtime subscription calls this from inside the write: the
   * engine publishes `data.record.created` / `data.record.updated` from the
   * write's engine body, after its `after*` hooks and BEFORE any unit of work
   * around the write commits — the write's own unit (opened when a metadata
   * hook can abort it) or a caller's `engine.transaction(…)` — and the
   * in-process realtime service awaits each subscriber, so the save waits for
   * the re-read, the split, the embedding call and the store write, and the
   * re-read rides the open transaction through the engine's ambient store.
   * If that unit then rolls back, the index is wrong in one of two ways: on a
   * match, the document stays built from a row that never committed; on a
   * miss, the document was deleted although the committed row may still
   * match. The reconcile, a later event of the row or a `reindexSource`
   * repairs it. The after-write hooks (the trigger on a kernel with no
   * `realtime` service) start this once the unit commits and never on a
   * rollback, off the write's response (`knowledge-record-hooks.ts`).
   * `data.record.restored` is published after the restore's own unit has
   * committed; with no `realtime` service an engine middleware hears the
   * restore instead and starts the sync of its rows the same way as the hooks. Bulk events (`data.records.*`) carry a count, not records, and
   * are not synced here — see the plugin's event bridge.
   *
   * Through the queue none of this holds: the triggers publish a message once
   * the write's unit commits and nothing for one that rolls back, the save
   * does not wait for the sync, and a failed sync is retried
   * ({@link enqueueRecordSync}, {@link processRecordSync}).
   *
   * Syncs of one document are serialized in this process
   * ({@link serializeRecordSync}), so two opposite events for one row cannot
   * interleave: each sync re-reads after the previous one finished, and the
   * last one leaves the index agreeing with the database. Inline, the chain
   * is awaited, so a write's sync can wait behind an earlier in-flight sync
   * of the same document; the index still ends consistent.
   *
   * [#38479] On a service the runtime composed, a call made before the boot's
   * enablement reading ({@link settleEnablement}) returns at once: the sync
   * is deferred past the reading, then skipped when held or run when enabled.
   * The same holds for {@link handleRecordDelete}.
   */
  handleRecordUpsert(object: string, record: Record<string, unknown>): Promise<void> {
    return KnowledgeRecordSyncFacet.handleRecordUpsert.call(knowledgeServiceHost.of(this), object, record);
  }

  private syncRecord(
    source: KnowledgeSource,
    object: string,
    recordId: unknown,
    payload: Record<string, unknown>,
  ): Promise<void> {
    return KnowledgeRecordSyncFacet.syncRecord.call(knowledgeServiceHost.of(this), source, object, recordId, payload);
  }

  private syncRow(
    source: KnowledgeSource,
    adapter: IKnowledgeAdapter,
    object: string,
    recordId: string | number,
    engine: IDataEngine,
  ): Promise<void> {
    return KnowledgeRecordSyncFacet.syncRow.call(
      knowledgeServiceHost.of(this),
      source,
      adapter,
      object,
      recordId,
      engine,
    );
  }

  private writeSynced(
    source: KnowledgeSource,
    adapter: IKnowledgeAdapter,
    doc: KnowledgeDocument,
    recordId: unknown,
  ): Promise<void> {
    return KnowledgeRecordSyncFacet.writeSynced.call(knowledgeServiceHost.of(this), source, adapter, doc, recordId);
  }

  private reportUnindexable(
    source: KnowledgeSource,
    adapter: IKnowledgeAdapter,
    f: { estimate: number; budget: number },
    recordId: unknown,
  ): void {
    return KnowledgeRecordSyncFacet.reportUnindexable.call(knowledgeServiceHost.of(this), source, adapter, f, recordId);
  }

  private reportWhereUnenforceable(source: KnowledgeSource): void {
    return KnowledgeRecordSyncFacet.reportWhereUnenforceable.call(knowledgeServiceHost.of(this), source);
  }

  private serializeRecordSync(key: string, task: () => Promise<void>): Promise<void> {
    return KnowledgeRecordSyncFacet.serializeRecordSync.call(knowledgeServiceHost.of(this), key, task);
  }

  private schemaFor(object: string): unknown {
    return KnowledgeRecordSyncFacet.schemaFor.call(knowledgeServiceHost.of(this), object);
  }

  /**
   * Apply an ObjectQL `data.record.deleted` event (the id is the payload's
   * `recordId`). Serialized with the upserts of the same document
   * ({@link serializeRecordSync}), so a delete cannot land between another
   * sync's re-read and its write.
   */
  handleRecordDelete(object: string, recordId: string): Promise<void> {
    return KnowledgeRecordSyncFacet.handleRecordDelete.call(knowledgeServiceHost.of(this), object, recordId);
  }

  // ── Internals ─────────────────────────────────────────────────────

  private requireEntry(sourceId: string): KnowledgeSourceEntry {
    return KnowledgeSourcesFacet.requireEntry.call(knowledgeServiceHost.of(this), sourceId);
  }

  private resolveSearchTargets(sourceIds?: string[]): KnowledgeSource[] {
    return KnowledgeSearchFacet.resolveSearchTargets.call(knowledgeServiceHost.of(this), sourceIds);
  }

  private admitSources(
    sources: KnowledgeSource[],
    ctx: ExecutionContext | undefined,
  ): Promise<AdmittedSource[]> {
    return KnowledgeAdmissionFacet.admitSources.call(knowledgeServiceHost.of(this), sources, ctx);
  }

  private admissionDeps(engine: IDataEngine): KnowledgeAdmissionDeps {
    return KnowledgeAdmissionFacet.admissionDeps.call(knowledgeServiceHost.of(this), engine);
  }

  /**
   * [ADR-0161 K4, guard two] Source admission at save: may `ctx`, the author
   * saving this `knowledge_source` item, themselves search what it would
   * index? The gates a search asks per caller ({@link admitSources}: the
   * object's package is not disabled, the API serves the object for `search`,
   * a system object opts into AI reads, every served field is queryable by
   * the caller) are asked once for the author, before the item is written.
   * Asked by every door that saves an item (`authoredKnowledgeSourceRefusal`,
   * `@objectstack/metadata-core`), never by the metadata protocol.
   *
   * `item` is the body as the door hands it to the protocol, not yet parsed.
   * What is read of it is `source.object`, `source.content`,
   * `source.metadataFields`, `source.documentBy`, each `source.affinity` entry
   * and the fields `source.where` reads (and `source.contentFields`, the spelling the
   * ADR-0087 kit renames to `content`, so a converted save is judged on the
   * fields it will index). An item with no object to judge is admitted here:
   * the protocol's parse refuses it with the schema's own prescription.
   *
   * A refusal is coded (ADR-0112) and names the object, and the field for the
   * field gate: `403 PERMISSION_DENIED`. Ahead of every gate, a source whose
   * object, listed field or `where` field does not exist is refused `400
   * VALIDATION_ERROR`, naming it and the rule `os validate` reports
   * (`knowledge-source-object-unknown`, `knowledge-source-field-unknown`,
   * `knowledge-source-where-field-unknown`),
   * decided from the object's definition alone ({@link absentSourceReference}),
   * so no answer about an object or a field that exists changes. Next, still
   * ahead of every permission arm, a `source.documentBy` that `metadataFields`
   * lists and that is not a single-valued parent link of the object
   * (`documentUnitOf`: a `lookup` or `master_detail` field, not `multiple`,
   * neither credential-class nor `internal`) is refused `400
   * VALIDATION_ERROR`, naming the field and the fix; then a `source.affinity`
   * entry whose listed `field` does not point at the object its `caller`
   * names (`sys_user` for `user`, `sys_business_unit` for `business_unit`,
   * {@link affinityTargetRefusalText}) is refused `400 VALIDATION_ERROR`,
   * naming the field and the fix, judged on the definition alone with no
   * record read. A source whose `adapter` names no
   * adapter this deployment mounts is refused `400 VALIDATION_ERROR`, naming
   * the source, the adapter and the mounted ones; an omitted `adapter` is not
   * (it is placed by {@link adapterIdFor}). That check is this door's only:
   * a package install (`isSystem`), a source registered in code and
   * `os validate` are not judged here, and for them the boot's reading
   * ({@link reportUnmountedAdapters}) and the `503` at index and search stay
   * the signal. Fails closed: with no data engine, a
   * gate that throws, or a security service that answers neither field
   * question, the save is refused `503 SERVICE_UNAVAILABLE`. The system
   * context is admitted, as it bypasses the gates at search.
   *
   * [ADR-0161 K8, the dated note on item 12] While this boot read a service
   * the runtime composed as not enabled ({@link settleEnablement}), an
   * author's save is refused `503 SERVICE_UNAVAILABLE` ahead of the identity
   * check and every gate, naming each half that is missing and its remedy
   * ({@link heldSourceSaveText}): a source saved then would be held and
   * never served. The package duplicate is not refused for it (its copies
   * are held like every other source), and the engine's own write is
   * admitted, so a shipped source still installs and is held.
   *
   * `options.door` words the sentences for the door that asks, and decides
   * whether the held refusal above applies (it does at `save`, never at
   * `duplicate`; the gates, and their status and code, are the same at
   * both): `save`, the default, for a
   * door that saves one item; `duplicate` for the package duplicate, which
   * copies a package's sources. Its caller is told the source cannot be
   * copied and to duplicate the package again, never to save the source, and
   * no "nothing was written": that door's own prefix says once that nothing
   * was copied.
   */
  admitAuthoredSource(
    item: unknown,
    ctx: ExecutionContext | undefined,
    options?: { door?: 'save' | 'duplicate' },
  ): Promise<{ admitted: true } | { admitted: false; status: number; code: string; message: string; object: string; field?: string }> {
    return KnowledgeAdmissionFacet.admitAuthoredSource.call(knowledgeServiceHost.of(this), item, ctx, options);
  }

  private unmountedAdapterSaveText(adapter: string, mounted: readonly string[], again: string): string {
    return KnowledgeAdmissionFacet.unmountedAdapterSaveText.call(
      knowledgeServiceHost.of(this),
      adapter,
      mounted,
      again,
    );
  }

  private reportGateFailure(object: string, err: Error): void {
    return KnowledgeAdmissionFacet.reportGateFailure.call(knowledgeServiceHost.of(this), object, err);
  }

  private readTenancyPosture(): Promise<TenancyPosture | undefined> {
    return KnowledgeAdmissionFacet.readTenancyPosture.call(knowledgeServiceHost.of(this));
  }

  private scopeByOrganization(
    sources: AdmittedSource[],
    ctx: ExecutionContext,
  ): Promise<AdmittedSource[]> {
    return KnowledgeAdmissionFacet.scopeByOrganization.call(knowledgeServiceHost.of(this), sources, ctx);
  }

  private sourcesForObject(object: string): KnowledgeSource[] {
    return KnowledgeAdmissionFacet.sourcesForObject.call(knowledgeServiceHost.of(this), object);
  }

  private applyPermissionFilter(
    hits: KnowledgeHit[],
    ctx: ExecutionContext | undefined,
    liveTitles = false,
  ): Promise<KnowledgeHit[]> {
    return KnowledgeAdmissionFacet.applyPermissionFilter.call(knowledgeServiceHost.of(this), hits, ctx, liveTitles);
  }

  // [#38660] The one place that reads this class's private members for its facets: the host each
  // stub hands its body (`knowledge-service-host.ts`), built once per service on first use.
  static {
    knowledgeServiceHost.install((service) => ({
      adapterFor: (...a) => service.adapterFor(...a),
      adapterIdFor: (...a) => service.adapterIdFor(...a),
      adapterLabel: (...a) => service.adapterLabel(...a),
      get adapters() { return service.adapters; },
      admissionDeps: (...a) => service.admissionDeps(...a),
      admitSources: (...a) => service.admitSources(...a),
      affinityFactsOf: (...a) => service.affinityFactsOf(...a),
      affinityOrderFor: (...a) => service.affinityOrderFor(...a),
      answerByRecord: (...a) => service.answerByRecord(...a),
      applyPermissionFilter: (...a) => service.applyPermissionFilter(...a),
      armReconcile: (...a) => service.armReconcile(...a),
      get backlogReconciles() { return service.backlogReconciles; },
      boundAdapterId: (...a) => service.boundAdapterId(...a),
      buildIfDue: (...a) => service.buildIfDue(...a),
      buildUnderLease: (...a) => service.buildUnderLease(...a),
      get builds() { return service.builds; },
      get buildsStopped() { return service.buildsStopped; },
      set buildsStopped(v) { service.buildsStopped = v; },
      cancelPendingReconcile: (...a) => service.cancelPendingReconcile(...a),
      checkFreshness: (...a) => service.checkFreshness(...a),
      checkScope: (...a) => service.checkScope(...a),
      clearRepairedFailures: (...a) => service.clearRepairedFailures(...a),
      closeStaleBuild: (...a) => service.closeStaleBuild(...a),
      completeBuild: (...a) => service.completeBuild(...a),
      considerBacklogReconcile: (...a) => service.considerBacklogReconcile(...a),
      coveredByBuild: (...a) => service.coveredByBuild(...a),
      deadLettersOf: (...a) => service.deadLettersOf(...a),
      get defaultTopK() { return service.defaultTopK; },
      describeSources: (...a) => service.describeSources(...a),
      dropUnverifiedHits: (...a) => service.dropUnverifiedHits(...a),
      get enablementPending() { return service.enablementPending; },
      set enablementPending(v) { service.enablementPending = v; },
      get enablementWaiters() { return service.enablementWaiters; },
      enqueueReconcile: (...a) => service.enqueueReconcile(...a),
      faceOfKey: (...a) => service.faceOfKey(...a),
      facedRefusals: (...a) => service.facedRefusals(...a),
      forget: (...a) => service.forget(...a),
      get freshnessRepairs() { return service.freshnessRepairs; },
      getAdapter: (...a) => service.getAdapter(...a),
      groupKeyOf: (...a) => service.groupKeyOf(...a),
      handed: (...a) => service.handed(...a),
      handedSources: (...a) => service.handedSources(...a),
      get held() { return service.held; },
      set held(v) { service.held = v; },
      label: (...a) => service.label(...a),
      listAdapters: (...a) => service.listAdapters(...a),
      get options() { return service.options; },
      get pendingReconciles() { return service.pendingReconciles; },
      pendingRecordSyncs: (...a) => service.pendingRecordSyncs(...a),
      planIndex: (...a) => service.planIndex(...a),
      planSearches: (...a) => service.planSearches(...a),
      prepareDocuments: (...a) => service.prepareDocuments(...a),
      publishRecordSyncs: (...a) => service.publishRecordSyncs(...a),
      readChunkTarget: (...a) => service.readChunkTarget(...a),
      readIndexStateOf: (...a) => service.readIndexStateOf(...a),
      readTenancyPosture: (...a) => service.readTenancyPosture(...a),
      readVisibleIds: (...a) => service.readVisibleIds(...a),
      rebuildOf: (...a) => service.rebuildOf(...a),
      reconcileExclusion: (...a) => service.reconcileExclusion(...a),
      reconcileOf: (...a) => service.reconcileOf(...a),
      reconcilePass: (...a) => service.reconcilePass(...a),
      get reconcileTail() { return service.reconcileTail; },
      set reconcileTail(v) { service.reconcileTail = v; },
      get reconcileUnlistedReported() { return service.reconcileUnlistedReported; },
      recordBuildEnd: (...a) => service.recordBuildEnd(...a),
      recordBuildProgress: (...a) => service.recordBuildProgress(...a),
      recordBuildStart: (...a) => service.recordBuildStart(...a),
      get recordSyncBacklog() { return service.recordSyncBacklog; },
      set recordSyncBacklog(v) { service.recordSyncBacklog = v; },
      get recordSyncPublisher() { return service.recordSyncPublisher; },
      get recordSyncQueueView() { return service.recordSyncQueueView; },
      get recordSyncTails() { return service.recordSyncTails; },
      recordSyncWaiting: (...a) => service.recordSyncWaiting(...a),
      refuseUnplacedSource: (...a) => service.refuseUnplacedSource(...a),
      get registry() { return service.registry; },
      get reindexTails() { return service.reindexTails; },
      reindexWith: (...a) => service.reindexWith(...a),
      repairStale: (...a) => service.repairStale(...a),
      reportGateFailure: (...a) => service.reportGateFailure(...a),
      reportUnindexable: (...a) => service.reportUnindexable(...a),
      reportWhereUnenforceable: (...a) => service.reportWhereUnenforceable(...a),
      requestSourceReconcile: (...a) => service.requestSourceReconcile(...a),
      requireEntry: (...a) => service.requireEntry(...a),
      resolveRecordSync: (...a) => service.resolveRecordSync(...a),
      resolveSearchTargets: (...a) => service.resolveSearchTargets(...a),
      get runningBuildIds() { return service.runningBuildIds; },
      schemaFor: (...a) => service.schemaFor(...a),
      get scopeAmbiguousReported() { return service.scopeAmbiguousReported; },
      scopeByOrganization: (...a) => service.scopeByOrganization(...a),
      get scopeIgnoredReported() { return service.scopeIgnoredReported; },
      searchByKey: (...a) => service.searchByKey(...a),
      searchRound: (...a) => service.searchRound(...a),
      get searchTerms() { return service.searchTerms; },
      searchWithRefusals: (...a) => service.searchWithRefusals(...a),
      serializeRecordSync: (...a) => service.serializeRecordSync(...a),
      get sourceListeners() { return service.sourceListeners; },
      sourceRowCount: (...a) => service.sourceRowCount(...a),
      get sourceRows() { return service.sourceRows; },
      sourcesChanged: (...a) => service.sourcesChanged(...a),
      sourcesForObject: (...a) => service.sourcesForObject(...a),
      sourcesGroupableBy: (...a) => service.sourcesGroupableBy(...a),
      sourcesInScope: (...a) => service.sourcesInScope(...a),
      sourcesNarrowedToVisible: (...a) => service.sourcesNarrowedToVisible(...a),
      storedCounts: (...a) => service.storedCounts(...a),
      syncRecord: (...a) => service.syncRecord(...a),
      syncRecordGroup: (...a) => service.syncRecordGroup(...a),
      syncRow: (...a) => service.syncRow(...a),
      syncRows: (...a) => service.syncRows(...a),
      syncStateIdentity: (...a) => service.syncStateIdentity(...a),
      get syncBacklog() { return service.syncBacklog; },
      get syncStateRecorded() { return service.syncStateRecorded; },
      syncStateWriteFailed: (...a) => service.syncStateWriteFailed(...a),
      get syncStateWriteReported() { return service.syncStateWriteReported; },
      set syncStateWriteReported(v) { service.syncStateWriteReported = v; },
      unmountedAdapterSaveText: (...a) => service.unmountedAdapterSaveText(...a),
      unprovenIndex: (...a) => service.unprovenIndex(...a),
      walkObjectSource: (...a) => service.walkObjectSource(...a),
      get whereUnenforceableReported() { return service.whereUnenforceableReported; },
      writeSynced: (...a) => service.writeSynced(...a),
    }));
  }
}
