// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#38660] Build, index state and reconcile: the bodies of `planIndex`,
 * `prepareDocuments`, `readChunkTarget`, `reindexSource`, `reindexWith`,
 * `walkObjectSource`, `completeBuild`, `readIndexStateOf`, `buildRecord`,
 * `rebuildSource`, `rebuildOf`, `buildUnderLease`, `syncStateIdentity`,
 * `syncStateWriteFailed`, `storedCounts`, `recordBuildStart`,
 * `recordBuildProgress`, `recordBuildEnd`, `closeStaleBuild`,
 * `closeInterruptedBuilds`, `buildSourcesAtBoot`, `buildReloadedSource`,
 * `buildIfDue`, `stopBuilds`, `reconcileSources`, `enqueueReconcile`,
 * `reconcilePass`, `reconcileOf`, `reconcileExclusion`, `requestReconcile`,
 * `armReconcile`, `cancelPendingReconcile`, moved out of `knowledge-service.ts`
 * whole.
 *
 * A MOVE, not a redesign. Each function below is the body of the
 * `KnowledgeService` member of the same name as it stood, re-indented one
 * level and otherwise unedited (a line inside a string or template literal
 * keeps its bytes). The member stays on the class as a one-call stub with its
 * signature, so the published declaration, an instance spy and a subclass
 * override are what they were; the class imports this module as
 * `KnowledgeIndexingFacet`. A public member keeps its docblock on the class, the
 * contract; a private member's docblock moved here with its body. The state
 * stays on `KnowledgeService`.
 *
 * A body reaches the service through `this`, typed as the part of
 * {@link KnowledgeIndexingHost} it reads: the stub hands it the host the class's static
 * block builds once per service (`knowledge-service-host.ts`), whose methods call the
 * service at call time and whose fields are getters (and a setter for a field
 * a body assigns). A body that reads nothing of the service is called without
 * one. The module imports `knowledge-service.ts` for types only, so the two
 * form no evaluation cycle. `index.ts` re-exports nothing from this module.
 */

import type {
  AdapterContext,
  IDataEngine,
  IKnowledgeAdapter,
  KnowledgeReindexOptions,
  KnowledgeReindexResult,
} from '@objectstack/spec/contracts';
import type { KnowledgeDocument, KnowledgeSource, ObjectKnowledgeSource } from '@objectstack/spec/ai';
import type { TenancyPosture } from '@objectstack/spec/security';
import { resolveSplit, splitDocument } from './split/index.js';
import { indexExpectation } from './knowledge-index-fingerprint.js';
import type { KnowledgeSourceEntry } from './knowledge-source-registry.js';
import {
  BUILD_LEASE_MS,
  BUILD_PROGRESS_LOG_INTERVAL_MS,
  BUILD_STALL_LIMIT_MS,
  type KnowledgeBuildFence,
  type KnowledgeBuildLock,
  type KnowledgeBuildLockHandle,
  type KnowledgeBuildProgress,
  type KnowledgeBuildRecord,
  type KnowledgeBuildTrigger,
  type KnowledgeIndexReading,
  type KnowledgeReconcileEntry,
  type KnowledgeReconcileReport,
  type KnowledgeReconcileRequest,
  RECONCILE_MAX_WAIT_MS,
  RECONCILE_QUIET_MS,
  buildLockKey,
  emptyBuildProgress,
  fencedCall,
  startBuildFence,
} from './knowledge-build.js';
import {
  type KnowledgeStoredBuildCounts,
  type KnowledgeSyncStateIdentity,
  type KnowledgeSyncStateStore,
  nextBuildId,
  storedBuildMessage,
} from './knowledge-sync-state.js';
import {
  type DurableBuild,
  type IndexPlan,
  MAX_REINDEX_FAILURES,
  type PurgeDocumentsOutcome,
  REINDEX_PAGE_SIZE,
  chainAfter,
  cloneBuildRecord,
  describeValue,
  errorText,
  heldSourcesError,
  isRecordId,
  listAdapterDocuments,
  operatorText,
  purgeDocuments,
  recordToDocument,
  systemContext,
} from './knowledge-service-top-level.js';
import type { KnowledgeService } from './knowledge-service.js';
import { syncBacklogOf } from './knowledge-sync-backlog.js';

/**
 * The `KnowledgeService` members the bodies in this module read: every one
 * of them, and no other. Each is typed AS the class member (an indexed
 * access on the class), so a change to a member's type on the class is a change
 * here too, and a name the class does not have does not compile. `readonly`
 * members are methods and fields no body here assigns; the others are fields a
 * body here assigns.
 */
export interface KnowledgeIndexingHost {
  readonly adapterFor: KnowledgeService['adapterFor'];
  readonly adapters: KnowledgeService['adapters'];
  readonly armReconcile: KnowledgeService['armReconcile'];
  readonly boundAdapterId: KnowledgeService['boundAdapterId'];
  readonly buildIfDue: KnowledgeService['buildIfDue'];
  readonly buildUnderLease: KnowledgeService['buildUnderLease'];
  readonly builds: KnowledgeService['builds'];
  buildsStopped: KnowledgeService['buildsStopped'];
  readonly enablementWaiters: KnowledgeService['enablementWaiters'];
  readonly cancelPendingReconcile: KnowledgeService['cancelPendingReconcile'];
  readonly clearRepairedFailures: KnowledgeService['clearRepairedFailures'];
  readonly closeStaleBuild: KnowledgeService['closeStaleBuild'];
  readonly completeBuild: KnowledgeService['completeBuild'];
  readonly enqueueReconcile: KnowledgeService['enqueueReconcile'];
  readonly held: KnowledgeService['held'];
  readonly label: KnowledgeService['label'];
  readonly options: KnowledgeService['options'];
  readonly pendingReconciles: KnowledgeService['pendingReconciles'];
  readonly planIndex: KnowledgeService['planIndex'];
  readonly prepareDocuments: KnowledgeService['prepareDocuments'];
  readonly readChunkTarget: KnowledgeService['readChunkTarget'];
  readonly readIndexStateOf: KnowledgeService['readIndexStateOf'];
  readonly readTenancyPosture: KnowledgeService['readTenancyPosture'];
  readonly rebuildOf: KnowledgeService['rebuildOf'];
  readonly reconcileExclusion: KnowledgeService['reconcileExclusion'];
  readonly reconcileOf: KnowledgeService['reconcileOf'];
  readonly reconcilePass: KnowledgeService['reconcilePass'];
  reconcileTail: KnowledgeService['reconcileTail'];
  readonly reconcileUnlistedReported: KnowledgeService['reconcileUnlistedReported'];
  readonly recordBuildEnd: KnowledgeService['recordBuildEnd'];
  readonly recordBuildProgress: KnowledgeService['recordBuildProgress'];
  readonly recordBuildStart: KnowledgeService['recordBuildStart'];
  readonly recordSyncTails: KnowledgeService['recordSyncTails'];
  readonly registry: KnowledgeService['registry'];
  readonly reindexTails: KnowledgeService['reindexTails'];
  readonly reindexWith: KnowledgeService['reindexWith'];
  readonly requireEntry: KnowledgeService['requireEntry'];
  readonly runningBuildIds: KnowledgeService['runningBuildIds'];
  readonly schemaFor: KnowledgeService['schemaFor'];
  readonly storedCounts: KnowledgeService['storedCounts'];
  readonly syncStateIdentity: KnowledgeService['syncStateIdentity'];
  readonly syncStateRecorded: KnowledgeService['syncStateRecorded'];
  readonly syncStateTails: KnowledgeService['syncStateTails'];
  readonly syncStateWriteFailed: KnowledgeService['syncStateWriteFailed'];
  syncStateWriteReported: KnowledgeService['syncStateWriteReported'];
  readonly walkObjectSource: KnowledgeService['walkObjectSource'];
}

/**
 * What every adapter call for `source` carries, read now (ADR-0161 K7; K8,
 * item 8): the split the service applies for this adapter — resolved from
 * the source's `split`, the settings page's `knowledge.chunk_target` and the
 * adapter's reported `embedding.maxInputTokens`, absent for an adapter that
 * does not take chunks — and the index fingerprint and recipe hash computed
 * over that same split, the adapter's descriptor and the source. One read
 * feeds both, so the fingerprint is always the fingerprint of the split the
 * documents were cut by. Never cached: the settings, the descriptor and the
 * object definition may each change between two calls.
 */
export async function planIndex(
  this: Pick<KnowledgeIndexingHost, 'readChunkTarget' | 'schemaFor'>,
  source: KnowledgeSource,
  adapter: IKnowledgeAdapter,
  chunkTarget: () => Promise<number | undefined> = () => this.readChunkTarget(),
): Promise<IndexPlan> {
  const split = adapter.capabilities?.chunks === true
    ? resolveSplit({
      split: source.source.split,
      chunkTarget: await chunkTarget(),
      maxInputTokens: adapter.embedding?.maxInputTokens,
    })
    : undefined;
  const index = indexExpectation(
    { source, embedding: adapter.embedding, ...(split === undefined ? {} : { split }) },
    { source, schema: this.schemaFor(source.source.object) },
  );
  return {
    source,
    adapter,
    ...(split === undefined ? {} : { split }),
    index,
    context: (reason) => ({ source, reason, index }),
  };
}

/**
 * The ONE place documents are split before an adapter sees them (ADR-0161
 * K1). An adapter that does not declare `capabilities.chunks` gets the
 * documents as they are, without `chunks` — it splits them itself, as
 * before. One that does gets each document with the passages of
 * {@link splitDocument}, under the split {@link planIndex} resolved for
 * this call: the source's `split`, the settings page's `knowledge.chunk_target`, and the
 * adapter's reported `embedding.maxInputTokens` — read for this call, never
 * cached. A document the split cannot index (a `whole` document over the
 * budget) is answered in `failed`, never truncated; the caller removes it.
 */
export function prepareDocuments(
  plan: IndexPlan,
  docs: KnowledgeDocument[],
): {
    ready: KnowledgeDocument[];
    failed: Array<{ documentId: string; reason: string; estimate: number; budget: number }>;
  } {
  const split = plan.split;
  if (split === undefined || docs.length === 0) return { ready: docs, failed: [] };
  const ready: KnowledgeDocument[] = [];
  const failed: Array<{ documentId: string; reason: string; estimate: number; budget: number }> = [];
  for (const doc of docs) {
    const out = splitDocument(doc, split);
    if (out.ok) ready.push({ ...doc, chunks: out.chunks });
    else failed.push({ documentId: doc.id, reason: out.reason, estimate: out.estimate, budget: out.budget });
  }
  return { ready, failed };
}

/** The settings page's `knowledge.chunk_target`, read now; `undefined` when unset or unreadable. */
export async function readChunkTarget(this: Pick<KnowledgeIndexingHost, 'options'>): Promise<number | undefined> {
  const resolve = this.options.resolveChunkTarget;
  if (!resolve) return undefined;
  try {
    return await resolve();
  } catch (err) {
    this.options.logger?.warn?.(
      `[knowledge] the settings page's knowledge.chunk_target could not be read (${errorText(err)}); ` +
        "splitting by the source's own split.maxChars, else 800.",
    );
    return undefined;
  }
}

/** The body of {@link KnowledgeService.reindexSource}; the member's docblock there is its contract. */
export async function reindexSource(
  this: Pick<KnowledgeIndexingHost, 'held' | 'reindexWith' | 'requireEntry'>,
  sourceId: string,
  opts: KnowledgeReindexOptions = {},
): Promise<KnowledgeReindexResult> {
  const entry = this.requireEntry(sourceId);
  if (this.held) throw heldSourcesError(this.held);
  return this.reindexWith(entry.handed, opts);
}

/**
 * {@link reindexSource}, with a sink a build's progress is reported to after
 * each page, and the build's fence (`knowledge-build.ts`) the walk asks
 * before each page.
 */
export async function reindexWith(
  this: Pick<KnowledgeIndexingHost, 'adapterFor' | 'options' | 'reindexTails' | 'walkObjectSource'>,
  source: KnowledgeSource,
  opts: KnowledgeReindexOptions,
  progress?: (step: KnowledgeBuildProgress) => void,
  fence?: KnowledgeBuildFence,
): Promise<KnowledgeReindexResult> {
  const adapter = this.adapterFor(source);

  const engine = this.options.dataEngine;
  if (!engine) {
    return {
      ok: false,
      discovered: 0,
      indexed: 0,
      skipped: 0,
      purged: null,
      failed: 0,
      failures: [],
      message: 'KnowledgeService has no IDataEngine bound; cannot walk the source.',
    };
  }

  return chainAfter(this.reindexTails, source.name, () =>
    this.walkObjectSource(source, source.source, adapter, engine, opts, progress, fence),
  );
}

/**
 * The paged walk of {@link reindexSource}; runs inside that source's chain.
 * Under a build's `fence` it stops before a page once the fence says so
 * (and before `beginBuild`, before each purge deletion, and before its
 * purge and completion), and stops waiting on a read, a
 * write, the listing, the purge or `beginBuild` once the build is
 * cancelled, so the source's chain is not held by such a call that never
 * answers. Each page and each purge deletion restarts the fence's bound.
 * The completion is not raced: the chain stays held until it settles (see
 * {@link completeBuild}).
 */
export async function walkObjectSource(
  this: Pick<
    KnowledgeIndexingHost,
    'completeBuild' | 'label' | 'options' | 'planIndex' | 'prepareDocuments' | 'readTenancyPosture' |
    'recordSyncTails' | 'schemaFor'
  >,
  source: KnowledgeSource,
  objSource: ObjectKnowledgeSource,
  adapter: IKnowledgeAdapter,
  engine: IDataEngine,
  opts: KnowledgeReindexOptions,
  progress?: (step: KnowledgeBuildProgress) => void,
  fence?: KnowledgeBuildFence,
): Promise<KnowledgeReindexResult> {
  const object = objSource.object;
  // `limit` keeps its meaning: a cap on the TOTAL rows the walk takes. A
  // fractional cap is floored; a negative or non-finite one is refused
  // rather than read as "nothing to do".
  if (opts.limit !== undefined && !(typeof opts.limit === 'number' && Number.isFinite(opts.limit) && opts.limit >= 0)) {
    return {
      ok: false,
      object,
      discovered: 0,
      indexed: 0,
      skipped: 0,
      purged: null,
      failed: 0,
      failures: [],
      message: `reindex of source '${this.label(source)}' refused: limit must be a non-negative finite number, got ${String(opts.limit)}.`,
    };
  }
  const cap = opts.limit === undefined ? undefined : Math.floor(opts.limit);
  // RLS-bypassing system context — this is a server-side admin op.
  const context = systemContext();

  if (opts.dryRun) {
    const total = await engine.count(object, { where: objSource.where }, { context });
    return {
      ok: true,
      object,
      discovered: cap === undefined ? total : Math.min(total, cap),
      indexed: 0,
      skipped: 0,
      purged: null,
      failed: 0,
      failures: [],
      message: 'dryRun=true; no documents pushed.',
    };
  }

  // The posture decides whether each document carries its record's
  // organization (ADR-0161 K8, item 9); read once per walk. A posture that
  // cannot be read stops the walk before any write: a document assembled
  // without its organization would drop out of every walled search.
  let posture: TenancyPosture | undefined;
  try {
    posture = await this.readTenancyPosture();
  } catch (err) {
    return {
      ok: false,
      object,
      discovered: 0,
      indexed: 0,
      skipped: 0,
      purged: null,
      message: `reindex of source '${this.label(source)}' refused: the tenancy posture could not be read (${errorText(err)}); nothing was written.`,
    };
  }

  // One plan for the whole walk: the split every page is cut by, and the
  // fingerprint and recipe hash every adapter call carries.
  const plan = await this.planIndex(source, adapter);
  const ctx = plan.context('reindex');

  // A complete walk is a build (K7, rule 3): the adapter is told before the
  // first write, and may open a generation for a new fingerprint — or refuse.
  const build = cap === undefined;
  // A build cancelled, or whose lease was lost, while its walk waited its
  // turn in the source's queue does not begin: `beginBuild` is where a store
  // that keeps generations takes its builder lock (K7, rule 2).
  const unbegun = fence?.stop();
  if (unbegun !== undefined) {
    return {
      ok: false,
      object,
      discovered: 0,
      indexed: 0,
      skipped: 0,
      purged: null,
      failed: 0,
      failures: [],
      message: `reindex of source '${source.id}' stopped before its build began, and nothing was written: ${unbegun.message}`,
    };
  }
  if (build && typeof adapter.beginBuild === 'function') {
    try {
      await fencedCall(fence, adapter.beginBuild(ctx));
    } catch (err) {
      return {
        ok: false,
        object,
        discovered: 0,
        indexed: 0,
        skipped: 0,
        purged: null,
        failed: 0,
        failures: [],
        message: `reindex of source '${this.label(source)}' refused: the adapter did not begin the build, and nothing was written. ${operatorText(err)}`,
      };
    }
  }

  // What the adapter holds before the walk: the skip's hashes, and the
  // purge's candidates once the walk is complete.
  // Raced against the build's bound like every call of the walk, so a store
  // that never answers frees the source's chain.
  let listing: Awaited<ReturnType<typeof listAdapterDocuments>>;
  try {
    listing = await fencedCall(fence, listAdapterDocuments(source, adapter, plan.index));
  } catch (err) {
    return {
      ok: false,
      object,
      discovered: 0,
      indexed: 0,
      skipped: 0,
      purged: null,
      failed: 0,
      failures: [],
      message: `reindex of source '${this.label(source)}' stopped before its first page: ${errorText(err)}`,
    };
  }
  const listed = listing.ok ? listing.documents : undefined;
  const listingNote = listing.ok || listing.reason === undefined
    ? undefined
    : `the adapter's document listing failed (${listing.reason}), so no document was skipped and none was purged.`;
  if (listingNote) this.options.logger?.warn?.(`[knowledge] reindex of source '${this.label(source)}': ${listingNote}`);

  const schema = this.schemaFor(object);
  const seen = new Set<string>();
  let discovered = 0;
  let indexed = 0;
  let skipped = 0;
  // Documents the split could not index (a `whole` document over the
  // embedder's budget): removed from the index, counted, and the first
  // MAX_REINDEX_FAILURES named.
  let failed = 0;
  const failures: Array<{ documentId: string; reason: string }> = [];
  let cursor: string | number | undefined;
  for (let page = 1; ; page++) {
    const want = cap === undefined ? REINDEX_PAGE_SIZE : Math.min(REINDEX_PAGE_SIZE, cap - discovered);
    if (!(want > 0)) break;
    const after = cursor === undefined ? '' : ` (after id '${cursor}')`;
    const stopped = (what: string): KnowledgeReindexResult => ({
      ok: false,
      object,
      discovered,
      indexed,
      skipped,
      purged: null,
      failed,
      failures: [...failures],
      message: `reindex of source '${this.label(source)}' stopped at page ${page}${after}: ${what}`,
    });
    // A build that lost its lease, or was cancelled, reads and embeds no
    // further page (the fence, `knowledge-build.ts`).
    const halt = fence?.stop();
    if (halt !== undefined) return stopped(halt.message);

    const byCursor = cursor === undefined ? undefined : { id: { $gt: cursor } };
    let rows: Array<Record<string, unknown>>;
    try {
      rows = await fencedCall(fence, engine.find(
        object,
        {
          where:
            byCursor === undefined
              ? objSource.where
              : objSource.where === undefined ? byCursor : { $and: [objSource.where, byCursor] },
          orderBy: [{ field: 'id', order: 'asc' }],
          limit: want,
        },
        { context },
      ));
    } catch (err) {
      return stopped(`the read failed: ${errorText(err)}`);
    }
    // Only an EMPTY page ends the walk. A short page does not: `find` does
    // not promise `min(limit, remaining)` rows — an `afterFind` hook may drop
    // rows from a page — so rows after a short page can still exist.
    // A read that answers no list is a failed read, never the end of the
    // source: read as an empty page it would make a complete walk of nothing
    // and hand every listed document to the purge.
    if (!Array.isArray(rows)) {
      return stopped(`the read answered ${describeValue(rows)} instead of a list of rows.`);
    }
    if (rows.length === 0) break;

    let docs: KnowledgeDocument[];
    try {
      docs = rows.map((row) => recordToDocument(source, objSource, row, schema, posture));
    } catch (err) {
      return stopped(`building the page's documents failed: ${errorText(err)}`);
    }
    // A document whose computed hash equals the one the adapter listed for it
    // is unchanged: it is not written again.
    const changed = listed === undefined
      ? docs
      : docs.filter((doc) => {
        const stored = listed.get(doc.id);
        return stored === undefined || stored !== doc.docHash;
      });
    // One split per changed document, for an adapter that takes chunks.
    const prepared = this.prepareDocuments(plan, changed);
    if (prepared.ready.length > 0) {
      try {
        await fencedCall(fence, adapter.upsert(prepared.ready, ctx));
      } catch (err) {
        return stopped(`the adapter upsert failed: ${operatorText(err)}`);
      }
    }
    // A document the split cannot index is removed — an older passage of it
    // must not keep answering for text the index no longer holds — and
    // reported, never truncated.
    if (prepared.failed.length > 0) {
      try {
        await fencedCall(fence, adapter.delete(prepared.failed.map((f) => f.documentId), ctx));
      } catch (err) {
        return stopped(`removing the page's documents that cannot be indexed failed: ${operatorText(err)}`);
      }
      for (const f of prepared.failed) {
        failed += 1;
        if (failures.length < MAX_REINDEX_FAILURES) failures.push({ documentId: f.documentId, reason: f.reason });
      }
    }
    for (const doc of docs) seen.add(doc.id);
    discovered += rows.length;
    indexed += prepared.ready.length;
    skipped += docs.length - changed.length;
    progress?.({ pages: page, discovered, indexed, skipped, failed });

    // The next page continues after this page's last id. A last row with no
    // id, or one that did not move past the cursor (an engine that ignored
    // the `id > cursor` condition), ends the walk rather than looping on it.
    const lastId = rows[rows.length - 1].id;
    if (!isRecordId(lastId)) {
      return stopped('the page was indexed, but its last row carries no id, so the walk cannot continue after it.');
    }
    if (lastId === cursor) {
      return stopped("the page was indexed, but its last row's id did not move past the cursor, so the walk cannot continue.");
    }
    cursor = lastId;
  }

  // A build that lost its lease after its last page neither purges nor
  // completes: another node may be building the source.
  const halted = fence?.stop();
  if (halted !== undefined) {
    return {
      ok: false,
      object,
      discovered,
      indexed,
      skipped,
      purged: null,
      failed,
      failures: [...failures],
      message: `reindex of source '${this.label(source)}' read every page, and stopped before its purge and completion: ${halted.message}`,
    };
  }

  // The purge runs only after a COMPLETE walk: a `limit` walk saw part of
  // the source, so "not seen" there means nothing (a failed page returned
  // above; `dryRun` returned before the walk).
  const failedNote = failed === 0
    ? undefined
    : `${failed} document(s) cannot be indexed under the source's split and were removed from the index ` +
      `(${failures.length === failed ? 'each' : `the first ${failures.length}`} named in failures).`;
  const done: KnowledgeReindexResult = {
    ok: true,
    object,
    discovered,
    indexed,
    skipped,
    purged: null,
    failed,
    failures,
    ...(failedNote === undefined ? {} : { message: failedNote }),
  };
  if (listingNote) return { ...done, message: failedNote === undefined ? listingNote : `${listingNote} ${failedNote}` };
  if (listed === undefined || cap !== undefined || (source.refresh?.onRecordChange ?? true) === false) {
    return build ? this.completeBuild(source, adapter, ctx, done, fence) : done;
  }

  const candidates = [...listed.keys()].filter((id) => !seen.has(id));
  let purge: PurgeDocumentsOutcome;
  try {
    purge = await fencedCall(fence, purgeDocuments({
      source,
      objSource,
      adapter,
      engine,
      candidates,
      // Each settled deletion (or confirmed keep) is progress: a large,
      // healthy purge restarts the fence's bound as it goes. A build that
      // lost its lease, or was cancelled, re-reads and deletes no further
      // candidate: the fence is asked once the candidate's turn comes.
      serialize: async (documentId, task) => {
        const outcome = await chainAfter(this.recordSyncTails, documentId, () => {
          const halt = fence?.stop();
          return halt === undefined ? task() : Promise.reject(new Error(halt.message));
        });
        fence?.progressed();
        return outcome;
      },
      index: plan.index,
    }));
  } catch (err) {
    return {
      ...done,
      ok: false,
      message: `reindex of source '${this.label(source)}' walked every page, and stopped during its purge: ${errorText(err)}`,
    };
  }
  if (purge.failure !== undefined) {
    const purgeHalt = fence?.stop();
    if (purgeHalt !== undefined) {
      return {
        ...done,
        ok: false,
        purged: purge.purged,
        message:
          `reindex of source '${source.id}' walked every page, and stopped during its purge after ` +
          `${purge.purged} deletion(s): ${purgeHalt.message}`,
      };
    }
    return {
      ...done,
      ok: false,
      purged: purge.purged,
      message:
        `reindex of source '${this.label(source)}' walked every page, but its purge stopped after ${purge.purged} ` +
        `deletion(s): ${purge.failure}${failedNote === undefined ? '' : ` ${failedNote}`}`,
    };
  }
  if (purge.foreign > 0) {
    return this.completeBuild(source, adapter, ctx, {
      ...done,
      purged: purge.purged,
      message:
        `${purge.foreign} listed document(s) carry an id that is not one this source derives from a record ` +
        `('${source.name}:' and the record id); they were kept, because no row can confirm them.` +
        (failedNote === undefined ? '' : ` ${failedNote}`),
    }, fence);
  }
  return this.completeBuild(source, adapter, ctx, { ...done, purged: purge.purged }, fence);
}

/**
 * The end of a complete build (ADR-0161 K8, item 8 c): the adapter's
 * `completeBuild`, once, with the fingerprint and recipe hash the walk
 * carried. An adapter without it records nothing. One that throws turns the
 * walk's result into `ok: false`: every page was written, but the adapter
 * did not record what it holds, so the next complete walk builds again.
 * Under a build's `fence`, a build that must stop (its lease lost during
 * the purge, or its bound passed) completes nothing. Once the completion
 * begins it is not a page: the fence's bound is disarmed
 * (`fence.completing()`) and the call is awaited however long it takes, so
 * a switch that began still commits and the record never reads
 * `timed-out` over it. The source's walk chain stays held until it settles,
 * so no rebuild on this node begins a build beside it.
 */
export async function completeBuild(
  this: Pick<KnowledgeIndexingHost, 'label'>,
  source: KnowledgeSource,
  adapter: IKnowledgeAdapter,
  ctx: AdapterContext,
  done: KnowledgeReindexResult,
  fence?: KnowledgeBuildFence,
): Promise<KnowledgeReindexResult> {
  const halt = fence?.stop();
  if (halt !== undefined) {
    return {
      ...done,
      ok: false,
      message: `reindex of source '${this.label(source)}' walked every page, and stopped before its completion: ${halt.message}`,
    };
  }
  if (typeof adapter.completeBuild !== 'function') return done;
  fence?.completing();
  try {
    await adapter.completeBuild(ctx);
    return done;
  } catch (err) {
    return {
      ...done,
      ok: false,
      message:
        `reindex of source '${this.label(source)}' walked every page, but the adapter did not complete the build ` +
        `(${operatorText(err)}).${done.message === undefined ? '' : ` ${done.message}`}`,
    };
  }
}

/** {@link readIndexState} of one registered source; the reading names it by its face. */
export async function readIndexStateOf(
  this: Pick<KnowledgeIndexingHost, 'adapterFor' | 'options' | 'planIndex'>,
  entry: KnowledgeSourceEntry,
): Promise<KnowledgeIndexReading> {
  const source = entry.handed;
  const reading = (state: KnowledgeIndexReading['state'], due: boolean, detail: string, held?: KnowledgeIndexReading['held']): KnowledgeIndexReading => ({
    sourceId: entry.face,
    state,
    due,
    detail,
    ...(held === undefined ? {} : { held }),
  });
  if (!this.options.dataEngine) {
    return reading('not-built-here', false, 'no data engine is bound, so the source cannot be walked.');
  }
  try {
    const adapter = this.adapterFor(source);
    const plan = await this.planIndex(source, adapter);
    const ctx = plan.context('reindex');
    if (typeof adapter.indexStatus === 'function') {
      const held = await adapter.indexStatus(ctx);
      const expected = plan.index;
      if (held.fingerprint === undefined && held.recipeHash === undefined && held.building !== true) {
        return reading('nothing', true, 'the adapter holds nothing for the source: it has never been built.', held);
      }
      // A first build opened a generation and has not completed it (it is
      // still running on some node, or it stopped part-way): there is no
      // active generation yet, so no other fingerprint to speak of.
      if (held.fingerprint === undefined) {
        return reading(
          'nothing',
          true,
          'a first build was started and has not completed (it is still running, or it stopped part-way): the adapter holds no complete index for the source.',
          held,
        );
      }
      if (held.fingerprint !== expected.fingerprint) {
        return reading(
          'new-fingerprint',
          true,
          'the index was built under another fingerprint (embedding model, dimensions or split): it is built anew.',
          held,
        );
      }
      if (held.recipeHash === undefined) {
        return typeof adapter.completeBuild === 'function'
          ? reading('no-recipe-hash', true, 'the index records no recipe hash: one complete rebuild records it.', held)
          : reading(
            'no-recipe-hash',
            false,
            `the adapter '${adapter.id}' records no recipe hash and has no completeBuild, so a changed recipe ` +
              "(the source's where, metadataFields, title rule or withheld fields) cannot be seen for it; nothing is rebuilt automatically.",
            held,
          );
      }
      if (held.recipeHash !== expected.recipeHash) {
        return reading(
          'recipe-changed',
          true,
          "the source's recipe changed since the last build (its where, metadataFields, title rule or withheld fields): it is rebuilt.",
          held,
        );
      }
      return reading('current', false, 'the index is current: same fingerprint, same recipe hash.', held);
    }
    if (typeof adapter.listDocuments === 'function') {
      const page = await adapter.listDocuments(ctx, { limit: 1 });
      const documents = Array.isArray(page?.documents) ? page.documents : undefined;
      if (documents === undefined) {
        return reading('unreadable', false, "the adapter's document listing answered no list of documents.");
      }
      return documents.length === 0
        ? reading('listed-empty', true, 'the adapter lists no document for the source: it has never been built.')
        : reading(
          'listed-documents',
          false,
          `the adapter '${adapter.id}' holds documents and reports no index status, so whether they are current cannot be read; nothing is rebuilt automatically.`,
        );
    }
    return reading(
      'unknown',
      false,
      `the adapter '${adapter.id}' has neither indexStatus nor listDocuments, so whether the source was ever built cannot be read; ` +
        'nothing is built automatically, and an operator rebuild (os knowledge rebuild) is the way.',
    );
  } catch (err) {
    return reading('unreadable', false, `what the adapter holds could not be read (${operatorText(err)}).`);
  }
}

/** The body of {@link KnowledgeService.buildRecord}; the member's docblock there is its contract. */
export function buildRecord(
  this: Pick<KnowledgeIndexingHost, 'builds' | 'registry'>,
  sourceId: string,
): KnowledgeBuildRecord | undefined {
  const entry = this.registry.resolve(sourceId);
  const record = entry === undefined ? undefined : this.builds.get(entry.key);
  return record === undefined ? undefined : cloneBuildRecord(record);
}

/** The body of {@link KnowledgeService.rebuildSource}; the member's docblock there is its contract. */
export async function rebuildSource(
  this: Pick<KnowledgeIndexingHost, 'held' | 'rebuildOf' | 'requireEntry'>,
  sourceId: string,
  opts: { trigger: KnowledgeBuildTrigger; onStarted?: (record: KnowledgeBuildRecord) => void },
): Promise<KnowledgeBuildRecord> {
  const entry = this.requireEntry(sourceId);
  if (this.held) throw heldSourcesError(this.held);
  return this.rebuildOf(entry, opts);
}

/**
 * {@link rebuildSource} of one registered source. The record names the
 * source by its face; the build's lock and this node's record of it are
 * held under its index key, which no two sources share.
 *
 * The durable record (`knowledge-sync-state.ts`) is written once the build
 * holds the lease and walks: its start, its counts at most every
 * {@link BUILD_PROGRESS_LOG_INTERVAL_MS}, and its end, which lands before
 * this resolves. A build that does not run (`not-run`) writes nothing: the
 * row keeps the build that ran. `onStarted` is told once, with the record,
 * when the walk began and its start is recorded, or when the build ended
 * without walking.
 */
export async function rebuildOf(
  this: Pick<KnowledgeIndexingHost, 'buildUnderLease' | 'builds' | 'runningBuildIds'>,
  entry: KnowledgeSourceEntry,
  opts: { trigger: KnowledgeBuildTrigger; onStarted?: (record: KnowledgeBuildRecord) => void },
): Promise<KnowledgeBuildRecord> {
  const running = this.builds.get(entry.key);
  if (running?.status === 'running') {
    const copy = cloneBuildRecord(running);
    opts.onStarted?.(copy);
    return copy;
  }
  const durable: DurableBuild = { chain: Promise.resolve() };
  try {
    return await this.buildUnderLease(entry, opts, durable);
  } finally {
    await durable.chain;
    if (durable.buildId !== undefined && this.runningBuildIds.get(entry.key) === durable.buildId) {
      this.runningBuildIds.delete(entry.key);
    }
  }
}

/** The body of {@link rebuildOf}; queues its durable writes on `durable.chain`. */
export async function buildUnderLease(
  this: Pick<
    KnowledgeIndexingHost,
    'builds' | 'closeStaleBuild' | 'options' | 'readIndexStateOf' | 'recordBuildEnd' | 'recordBuildProgress' |
    'recordBuildStart' | 'reindexWith'
  >,
  entry: KnowledgeSourceEntry,
  opts: { trigger: KnowledgeBuildTrigger; onStarted?: (record: KnowledgeBuildRecord) => void },
  durable: DurableBuild,
): Promise<KnowledgeBuildRecord> {
  const source = entry.handed;
  const record: KnowledgeBuildRecord = {
    sourceId: entry.face,
    trigger: opts.trigger,
    status: 'running',
    startedAt: new Date().toISOString(),
    progress: emptyBuildProgress(),
  };
  this.builds.set(entry.key, record);
  const logger = this.options.logger;
  const label = `[knowledge] build of source '${entry.face}' (${opts.trigger})`;
  let announced = false;
  const announce = (): void => {
    if (announced) return;
    announced = true;
    opts.onStarted?.(cloneBuildRecord(record));
  };
  const finish = (
    status: Exclude<KnowledgeBuildRecord['status'], 'running'>,
    message: string | undefined,
    result?: KnowledgeReindexResult,
  ): KnowledgeBuildRecord => {
    record.status = status;
    record.finishedAt = new Date().toISOString();
    if (message !== undefined) record.message = message;
    if (result !== undefined) record.result = result;
    if (status !== 'not-run') this.recordBuildEnd(entry, record, durable);
    announce();
    return cloneBuildRecord(record);
  };

  let lock: KnowledgeBuildLock | undefined;
  try {
    lock = this.options.resolveBuildLock?.();
  } catch (err) {
    const message = `the cluster service could not be read (${errorText(err)}), so no node can prove it alone builds the source; nothing was built.`;
    logger?.warn(`${label}: ${message}`);
    return finish('not-run', message);
  }
  let handle: KnowledgeBuildLockHandle | null = null;
  if (lock) {
    try {
      handle = await lock.acquire(buildLockKey(entry.key), { ttlMs: BUILD_LEASE_MS, waitMs: 0 });
    } catch (err) {
      const message = `the cluster lock did not answer (${errorText(err)}), so no node can prove it alone builds the source; nothing was built.`;
      logger?.warn(`${label}: ${message}`);
      return finish('not-run', message);
    }
    if (!handle) {
      const message = 'another node holds the build of this source; this node built nothing.';
      logger?.info?.(`${label}: ${message}`);
      return finish('not-run', message);
    }
  }
  const fence = startBuildFence({
    handle,
    leaseMs: BUILD_LEASE_MS,
    stallMs: BUILD_STALL_LIMIT_MS,
    onRenewFailure: (err, held) => {
      logger?.warn(
        `${label}: the cluster lease could not be renewed (${errorText(err)}). ` +
          (held
            ? 'Renewal is retried; the build stops before its next page if the lease lapses.'
            : 'The lease is lost; the build stops before its next page.'),
      );
    },
  });
  try {
    // This node holds the source's lease (or is the only node): a build the
    // record still reads `running` is one whose node stopped.
    await this.closeStaleBuild(entry);
    if (opts.trigger === 'boot' || opts.trigger === 'reload') {
      const reading = await this.readIndexStateOf(entry);
      if (!reading.due) {
        const message = `nothing to build once the lock was held: ${reading.detail}`;
        logger?.info?.(`${label}: ${message}`);
        return finish('not-run', message);
      }
    }
    await this.recordBuildStart(entry, record, durable);
    announce();
    logger?.info?.(
      `${label} started: every row the source's where matches is read, and the content fields of each one the ` +
        'adapter does not already hold unchanged are sent to the embedding provider, which bills for them.',
    );
    let lastLogged = Date.now();
    const walk = this.reindexWith(source, {}, (step) => {
      // A walk the build stopped waiting on writes no progress into its ended record.
      if (record.status !== 'running') return;
      fence.progressed();
      record.progress = { ...step };
      const now = Date.now();
      if (now - lastLogged < BUILD_PROGRESS_LOG_INTERVAL_MS) return;
      lastLogged = now;
      logger?.info?.(
        `${label}: page ${step.pages}, ${step.discovered} row(s) read, ${step.indexed} written, ` +
          `${step.skipped} unchanged, ${step.failed} cannot be indexed.`,
      );
      this.recordBuildProgress(entry, record, durable);
    }, fence);
    // Cancelled at the stall bound: the walk is no longer waited on (it
    // stops at its next page if the call it waits on ever answers).
    walk.catch(() => undefined);
    const raced = await Promise.race([walk, fence.cancelled.then((stop) => ({ stop }))]);
    if ('stop' in raced) {
      logger?.warn(
        `${label} was cancelled: ${raced.stop.message} The adapter keeps what it held; ` +
          'the next reconcile, boot or operator rebuild builds again.',
      );
      return finish(raced.stop.reason, raced.stop.message);
    }
    const result = raced;
    record.progress = {
      pages: record.progress.pages,
      discovered: result.discovered,
      indexed: result.indexed,
      skipped: result.skipped ?? 0,
      failed: result.failed ?? 0,
    };
    const totals =
      `${result.discovered} row(s) read, ${result.indexed} written, ${result.skipped ?? 0} unchanged, ` +
      `${result.purged ?? 'none'} purged, ${result.failed ?? 0} cannot be indexed`;
    const stop = result.ok ? undefined : fence.stop();
    if (!result.ok) {
      logger?.warn(
        `${label} did not finish (${totals}): ${result.message ?? 'no reason given'} ` +
          'The adapter keeps what it held; the next reconcile, boot or operator rebuild builds again.',
      );
      return finish(stop?.reason ?? 'failed', result.message, result);
    }
    logger?.info?.(`${label} finished: ${totals}.${result.message === undefined ? '' : ` ${result.message}`}`);
    return finish('done', result.message, result);
  } catch (err) {
    const message = `the build threw: ${operatorText(err)}`;
    logger?.warn(`${label} did not finish: ${message} The adapter keeps what it held; the next reconcile, boot or operator rebuild builds again.`);
    return finish('failed', message);
  } finally {
    fence.close();
    // The build's end lands before its lease is released, so a node that
    // takes the lease next never reads this finished build as `running`.
    await durable.chain;
    if (handle) {
      try {
        await handle.release();
      } catch (err) {
        // The lease still frees itself on its TTL; the build itself ran.
        logger?.warn(`${label}: the cluster lock could not be released (${errorText(err)}); it frees itself when its lease ends.`);
      }
    }
  }
}

/** The source as its sync-state row names it. */
export function syncStateIdentity(
  this: Pick<KnowledgeIndexingHost, 'boundAdapterId'>,
  entry: KnowledgeSourceEntry,
): KnowledgeSyncStateIdentity {
  const adapter = this.boundAdapterId(entry.handed);
  return {
    key: entry.key,
    source: entry.face,
    label: entry.authored.label,
    ...(entry.packageId === undefined ? {} : { packageId: entry.packageId }),
    ...(adapter === undefined ? {} : { adapter }),
    object: entry.handed.source.object,
  };
}

/**
 * A sync-state write failed: the record no longer matches what happened,
 * while everything else looks normal. Said once, at `error`, with what is
 * lost and the fix; never thrown into the build or the sync it records.
 */
export function syncStateWriteFailed(
  this: Pick<KnowledgeIndexingHost, 'options' | 'syncStateWriteReported'>,
  what: string,
  err: unknown,
): void {
  if (this.syncStateWriteReported) {
    this.options.logger?.debug?.(`[knowledge] ${what} (${errorText(err)}).`);
    return;
  }
  this.syncStateWriteReported = true;
  const report =
    `[knowledge] ${what} (${errorText(err)}): the source's sync state in sys_knowledge_sync_state (its last build ` +
    'and its failed syncs, what index_status and Setup show on every node) no longer says what happened, and ' +
    'nothing else looks wrong. Check that schema sync ran for sys_knowledge_sync_state on the default datasource; ' +
    'the next build rewrites the row. Said once; later failures are logged at debug.';
  if (this.options.logger?.error) this.options.logger.error(report);
  else this.options.logger?.warn?.(report);
}

/** The record's counts of a build record. */
export function storedCounts(record: KnowledgeBuildRecord): KnowledgeStoredBuildCounts {
  return {
    pages: record.progress.pages,
    discovered: record.progress.discovered,
    indexed: record.progress.indexed,
    skipped: record.progress.skipped,
    purged: record.result?.purged ?? null,
    failed: record.progress.failed,
  };
}

/** Record a build's start; the build waits for it, so every node reads `running` once the walk begins. */
export async function recordBuildStart(
  this: Pick<
    KnowledgeIndexingHost,
    'options' | 'registry' | 'runningBuildIds' | 'syncStateIdentity' | 'syncStateRecorded' | 'syncStateTails' |
    'syncStateWriteFailed'
  >,
  entry: KnowledgeSourceEntry,
  record: KnowledgeBuildRecord,
  durable: DurableBuild,
): Promise<void> {
  const store = this.options.syncState;
  if (!store) return;
  const buildId = nextBuildId();
  durable.buildId = buildId;
  this.runningBuildIds.set(entry.key, buildId);
  try {
    await chainAfter(this.syncStateTails, entry.key, async () => {
      // The label the source has now: it may have changed while the build waited for its lease.
      const { label } = (this.registry.byIndexKey(entry.key) ?? entry).authored;
      await store.startBuild({ ...this.syncStateIdentity(entry), label }, buildId, record.trigger, record.startedAt);
      this.syncStateRecorded.set(entry.key, label);
    });
  } catch (err) {
    this.syncStateWriteFailed(`the start of the build of source '${entry.face}' was not recorded`, err);
  }
}

/** Queue a running build's counts (the walk does not wait for it). */
export function recordBuildProgress(
  this: Pick<KnowledgeIndexingHost, 'options' | 'storedCounts' | 'syncStateWriteFailed'>,
  entry: KnowledgeSourceEntry,
  record: KnowledgeBuildRecord,
  durable: DurableBuild,
): void {
  const store = this.options.syncState;
  const buildId = durable.buildId;
  if (!store || buildId === undefined) return;
  const counts = this.storedCounts(record);
  durable.chain = durable.chain.then(async () => {
    try {
      await store.progressBuild(entry.key, buildId, counts);
    } catch (err) {
      this.syncStateWriteFailed(`the progress of the build of source '${entry.face}' was not recorded`, err);
    }
  });
}

/** Queue a build's end; {@link rebuildOf} resolves once it landed. */
export function recordBuildEnd(
  this: Pick<KnowledgeIndexingHost, 'options' | 'storedCounts' | 'syncStateWriteFailed'>,
  entry: KnowledgeSourceEntry,
  record: KnowledgeBuildRecord,
  durable: DurableBuild,
): void {
  const store = this.options.syncState;
  const buildId = durable.buildId;
  if (!store || buildId === undefined || record.status === 'running' || record.status === 'not-run') return;
  const status = record.status;
  const counts = this.storedCounts(record);
  const finishedAt = record.finishedAt ?? new Date().toISOString();
  durable.chain = durable.chain.then(async () => {
    try {
      const landed = await store.finishBuild(entry.key, buildId, {
        status,
        finishedAt,
        counts,
        message: storedBuildMessage({ status, counts }),
      });
      if (!landed) {
        this.options.logger?.info?.(
          `[knowledge] the end of the build of source '${entry.face}' (${status}) was not recorded: another build ` +
            'has taken the source over since, and the record keeps that one.',
        );
      }
    } catch (err) {
      this.syncStateWriteFailed(`the end of the build of source '${entry.face}' was not recorded`, err);
    }
  });
}

/**
 * Close the build the record reads `running` for `entry` as `interrupted`,
 * when it is not one this node runs. Called by a node that holds the
 * source's lease (or the only node), so no live build can be the one the
 * record names. Never throws.
 */
export async function closeStaleBuild(
  this: Pick<KnowledgeIndexingHost, 'options' | 'runningBuildIds' | 'syncStateWriteFailed'>,
  entry: KnowledgeSourceEntry,
): Promise<boolean> {
  const store = this.options.syncState;
  if (!store) return false;
  try {
    const state = await store.read(entry.key);
    if (state?.build?.status !== 'running' || state.buildId === undefined) return false;
    if (this.runningBuildIds.get(entry.key) === state.buildId) return false;
    const closed = await store.closeInterrupted(entry.key, state.buildId, new Date().toISOString());
    if (closed) {
      this.options.logger?.info?.(
        `[knowledge] source '${entry.face}': the ${state.build.trigger} build started ${state.build.startedAt} ` +
          'by a node that stopped before it ended is closed as interrupted.',
      );
    }
    return closed;
  } catch (err) {
    this.syncStateWriteFailed(`the interrupted build of source '${entry.face}' was not closed`, err);
    return false;
  }
}

/** The body of {@link KnowledgeService.closeInterruptedBuilds}; the member's docblock there is its contract. */
export async function closeInterruptedBuilds(
  this: Pick<KnowledgeIndexingHost, 'options' | 'runningBuildIds' | 'syncStateWriteFailed'>,
): Promise<number> {
  const store = this.options.syncState;
  if (!store) return 0;
  let running: Awaited<ReturnType<KnowledgeSyncStateStore['runningBuilds']>>;
  try {
    running = await store.runningBuilds();
  } catch (err) {
    this.syncStateWriteFailed('the builds a stopped node left running could not be read at boot', err);
    return 0;
  }
  let closed = 0;
  for (const state of running) {
    if (state.buildId === undefined) continue;
    if (this.runningBuildIds.get(state.key) === state.buildId) continue;
    let lock: KnowledgeBuildLock | undefined;
    let handle: KnowledgeBuildLockHandle | null = null;
    try {
      lock = this.options.resolveBuildLock?.();
      if (lock) {
        handle = await lock.acquire(buildLockKey(state.key), { ttlMs: BUILD_LEASE_MS, waitMs: 0 });
        if (!handle) continue; // A node is building it now.
      }
    } catch (err) {
      // The lock, not the record: the build is left as it reads, and the
      // next node that takes the source's lease closes it.
      this.options.logger?.warn?.(
        `[knowledge] the build of source '${state.source}' a stopped node may have left running was not closed at ` +
          `boot: the cluster lock did not answer (${errorText(err)}). The next node that takes the source's build ` +
          'lease closes it.',
      );
      continue;
    }
    try {
      if (await store.closeInterrupted(state.key, state.buildId, new Date().toISOString())) closed++;
    } catch (err) {
      this.syncStateWriteFailed(`the interrupted build of source '${state.source}' was not closed at boot`, err);
    } finally {
      if (handle) await handle.release().catch(() => undefined);
    }
  }
  if (closed > 0) {
    this.options.logger?.info?.(
      `[knowledge] ${closed} build(s) a stopped node left running are closed as interrupted in sys_knowledge_sync_state.`,
    );
  }
  return closed;
}

/** The body of {@link KnowledgeService.buildSourcesAtBoot}; the member's docblock there is its contract. */
export async function buildSourcesAtBoot(
  this: Pick<KnowledgeIndexingHost, 'buildIfDue' | 'buildsStopped' | 'held' | 'options' | 'registry'>,
): Promise<void> {
  if (this.held) return;
  let entries: KnowledgeSourceEntry[];
  try {
    entries = this.registry.entries();
  } catch (err) {
    this.options.logger?.warn(`[knowledge] the boot build pass could not list the sources (${operatorText(err)}); none is built at boot.`);
    return;
  }
  for (const entry of entries) {
    if (this.buildsStopped) return;
    await this.buildIfDue(entry, 'boot');
  }
}

/** The body of {@link KnowledgeService.buildReloadedSource}; the member's docblock there is its contract. */
export async function buildReloadedSource(
  this: Pick<KnowledgeIndexingHost, 'buildIfDue' | 'buildsStopped' | 'held' | 'registry'>,
  key: string,
): Promise<void> {
  const entry = this.registry.byIndexKey(key);
  if (entry && !this.buildsStopped && !this.held) await this.buildIfDue(entry, 'reload');
}

/** One source of {@link buildSourcesAtBoot}. Never rejects. */
export async function buildIfDue(
  this: Pick<KnowledgeIndexingHost, 'adapters' | 'boundAdapterId' | 'options' | 'readIndexStateOf' | 'rebuildOf'>,
  entry: KnowledgeSourceEntry,
  trigger: KnowledgeBuildTrigger,
): Promise<void> {
  const logger = this.options.logger;
  const when = trigger === 'boot' ? 'at boot' : 'on reload';
  try {
    if ((entry.authored.refresh?.onRecordChange ?? true) === false) {
      logger?.debug?.(`[knowledge] source '${entry.face}': refresh.onRecordChange is false, so an external indexer owns its index; it is not built ${when}.`);
      return;
    }
    // A source whose adapter is not mounted is named once at boot, at
    // `error`, by the boot's reading (`reportUnmountedAdapters`); the pass
    // adds no second line for it. On reload no reading runs, so the line
    // below is the one that names it. A source that names no adapter and
    // cannot be placed is named by the same reading.
    if (trigger === 'boot') {
      const adapterId = this.boundAdapterId(entry.handed);
      if (adapterId === undefined || !this.adapters.has(adapterId)) return;
    }
    const reading = await this.readIndexStateOf(entry);
    if (reading.due) {
      logger?.info?.(`[knowledge] source '${entry.face}' is built now: ${reading.detail}`);
      await this.rebuildOf(entry, { trigger });
      return;
    }
    const line = `[knowledge] source '${entry.face}' is not built ${when}: ${reading.detail}`;
    // What cannot be seen or read is said once, at `warn` (K7: "the
    // service says so once"); a source that is current, or whose adapter
    // holds documents it reports no status for, is ordinary.
    if (reading.state === 'unknown' || reading.state === 'unreadable' || reading.state === 'no-recipe-hash') {
      logger?.warn(line);
    } else {
      logger?.info?.(line);
    }
  } catch (err) {
    logger?.warn(`[knowledge] source '${entry.face}': the build pass failed for it (${operatorText(err)}).`);
  }
}

/** The body of {@link KnowledgeService.stopBuilds}; the member's docblock there is its contract. */
export function stopBuilds(
  this: Pick<KnowledgeIndexingHost, 'buildsStopped' | 'cancelPendingReconcile' | 'enablementWaiters' | 'pendingReconciles'>,
): void {
  this.buildsStopped = true;
  // [#38479] A record sync still waiting for the boot's enablement reading
  // (a boot that failed before it) stops waiting, so the queue's worker is not
  // left waiting while it is unsubscribed. [#39421] Its message is released to
  // the queue's retry, not completed (`enablementSettled`).
  for (const wake of this.enablementWaiters.splice(0)) wake(false);
  for (const key of [...this.pendingReconciles.keys()]) this.cancelPendingReconcile(key);
}

/** The body of {@link KnowledgeService.reconcileSources}; the member's docblock there is its contract. */
export function reconcileSources(
  this: Pick<KnowledgeIndexingHost, 'enqueueReconcile' | 'held' | 'registry'>,
  opts: { sources?: string[] } = {},
): Promise<KnowledgeReconcileReport> {
  const names = opts.sources;
  // Held, the pass walks nothing: no store is called while not enabled.
  return this.enqueueReconcile(() =>
    this.held
      ? []
      : names === undefined
      ? this.registry.entries()
      : names.map((name) => this.registry.resolve(name)).filter((e): e is KnowledgeSourceEntry => e !== undefined),
  );
}

/** Queue one reconcile pass over the entries `select` answers when its turn comes. */
export function enqueueReconcile(
  this: Pick<KnowledgeIndexingHost, 'reconcilePass' | 'reconcileTail'>,
  select: () => KnowledgeSourceEntry[],
): Promise<KnowledgeReconcileReport> {
  const pass = this.reconcileTail.then(() => this.reconcilePass(select));
  this.reconcileTail = pass.then(() => undefined, () => undefined);
  return pass;
}

/** One pass of {@link reconcileSources}; runs after the pass before it. */
export async function reconcilePass(
  this: Pick<KnowledgeIndexingHost, 'buildsStopped' | 'options' | 'reconcileOf' | 'registry'>,
  select: () => KnowledgeSourceEntry[],
): Promise<KnowledgeReconcileReport> {
  const startedAt = new Date().toISOString();
  const report: KnowledgeReconcileReport = { startedAt, finishedAt: startedAt, sources: [], unfinished: [] };
  let entries: KnowledgeSourceEntry[];
  try {
    entries = select();
  } catch (err) {
    this.options.logger?.warn(`[knowledge] the reconcile could not list the sources (${operatorText(err)}); none was reconciled.`);
    report.unfinished.push({ sourceId: '*', status: 'failed', message: `the sources could not be listed (${operatorText(err)})` });
    report.finishedAt = new Date().toISOString();
    return report;
  }
  for (const entry of entries) {
    if (this.buildsStopped) break;
    // A source removed while the pass ran is not walked.
    if (this.registry.byIndexKey(entry.key) !== entry) continue;
    const done = await this.reconcileOf(entry);
    report.sources.push(done);
    const status = done.record?.status;
    if (status === 'failed' || status === 'lease-lost' || status === 'timed-out') {
      report.unfinished.push({ sourceId: entry.face, status, ...(done.record?.message === undefined ? {} : { message: done.record.message }) });
    }
  }
  report.finishedAt = new Date().toISOString();
  return report;
}

/** One source of a reconcile pass. Never rejects. */
export async function reconcileOf(
  this: Pick<
    KnowledgeIndexingHost,
    'clearRepairedFailures' | 'options' | 'readIndexStateOf' | 'rebuildOf' | 'reconcileExclusion' |
    'reconcileUnlistedReported' | 'syncStateWriteFailed'
  >,
  entry: KnowledgeSourceEntry,
): Promise<KnowledgeReconcileEntry> {
  const logger = this.options.logger;
  const left = (why: string): KnowledgeReconcileEntry => ({ sourceId: entry.face, left: why });
  try {
    const why = this.reconcileExclusion(entry);
    if (why !== undefined) {
      if (why.unlisted) {
        if (!this.reconcileUnlistedReported.has(entry.key)) {
          this.reconcileUnlistedReported.add(entry.key);
          logger?.warn(`[knowledge] source '${entry.face}' is not reconciled: ${why.text}`);
        }
      } else {
        logger?.debug?.(`[knowledge] source '${entry.face}' is not reconciled: ${why.text}`);
      }
      return left(why.text);
    }
    const reading = await this.readIndexStateOf(entry);
    logger?.info?.(
      reading.due
        ? `[knowledge] source '${entry.face}' is built by the reconcile now: ${reading.detail}`
        : `[knowledge] source '${entry.face}' is reconciled now (${reading.state}): ${reading.detail}`,
    );
    const record = await this.rebuildOf(entry, { trigger: 'reconcile' });
    // [ADR-0161 K1] The reconcile is the failure count's reader: a walk that
    // completed re-read every row, so the syncs that failed before it began
    // are repaired or no longer apply.
    if (record.status === 'done') await this.clearRepairedFailures(entry, record.startedAt);
    // [#38489] A walk that completed and purged covers the syncs queued before
    // it began: the source's backlog restarts at zero, no message read.
    if (record.status === 'done' && record.result?.ok !== false && typeof record.result?.purged === 'number') {
      await syncBacklogOf(this).reset(entry.key);
    }
    return { sourceId: entry.face, record };
  } catch (err) {
    const message = `the reconcile failed for it (${operatorText(err)}).`;
    logger?.warn(`[knowledge] source '${entry.face}': ${message}`);
    const now = new Date().toISOString();
    return {
      sourceId: entry.face,
      record: { sourceId: entry.face, trigger: 'reconcile', status: 'failed', startedAt: now, finishedAt: now, progress: emptyBuildProgress(), message },
    };
  }
}

/**
 * Why the reconcile does not walk `entry`, or `undefined` when it does.
 * `unlisted` marks the one exclusion said at `warn`: a store that lists no
 * documents. An adapter that is not mounted is walked, so its build fails
 * and names it.
 */
export function reconcileExclusion(
  this: Pick<KnowledgeIndexingHost, 'adapters' | 'boundAdapterId' | 'options'>,
  entry: KnowledgeSourceEntry,
): { text: string; unlisted: boolean } | undefined {
  if ((entry.authored.refresh?.onRecordChange ?? true) === false) {
    return { text: 'refresh.onRecordChange is false, so an external indexer owns its index.', unlisted: false };
  }
  if (!this.options.dataEngine) {
    return { text: 'no data engine is bound, so the source cannot be walked.', unlisted: false };
  }
  const adapterId = this.boundAdapterId(entry.handed);
  const adapter = adapterId === undefined ? undefined : this.adapters.get(adapterId);
  if (adapter && typeof adapter.listDocuments !== 'function') {
    return {
      text:
        `its adapter '${adapter.id}' does not list its documents (no listDocuments), so a walk could neither skip ` +
        'an unchanged document nor purge a stale one: it would send every document to the embedding provider again ' +
        'and remove nothing. Rows deleted or changed without an event stay as they are in its index until an ' +
        'operator rebuild (os knowledge rebuild).',
      unlisted: true,
    };
  }
  return undefined;
}

/** The body of {@link KnowledgeService.requestReconcile}; the member's docblock there is its contract. */
export function requestReconcile(
  this: Pick<
    KnowledgeIndexingHost,
    'armReconcile' | 'buildsStopped' | 'held' | 'options' | 'reconcileExclusion' | 'registry'
  >,
  object: string,
): KnowledgeReconcileRequest {
  const request: KnowledgeReconcileRequest = { scheduled: [], unreconcilable: [] };
  if (this.buildsStopped || this.held) return request;
  for (const entry of this.registry.entries()) {
    if (entry.handed.source.object !== object) continue;
    const why = this.reconcileExclusion(entry);
    if (why !== undefined) {
      // An external indexer's index is not this service's to call stale.
      if (why.unlisted || !this.options.dataEngine) request.unreconcilable.push(entry.face);
      continue;
    }
    this.armReconcile(entry.key, Date.now());
    request.scheduled.push(entry.face);
  }
  return request;
}

/** (Re)arm the pending reconcile of the source under `key`; `now` is when the request arrived. */
export function armReconcile(
  this: Pick<
    KnowledgeIndexingHost,
    'armReconcile' | 'builds' | 'buildsStopped' | 'enqueueReconcile' | 'held' | 'pendingReconciles' | 'registry'
  >,
  key: string,
  now: number,
): void {
  const pending = this.pendingReconciles.get(key);
  const firstAt = pending?.firstAt ?? now;
  if (pending) clearTimeout(pending.timer);
  const wait = Math.max(0, Math.min(RECONCILE_QUIET_MS, firstAt + RECONCILE_MAX_WAIT_MS - now));
  const timer = setTimeout(() => {
    this.pendingReconciles.delete(key);
    const entry = this.registry.byIndexKey(key);
    if (!entry || this.buildsStopped || this.held) return;
    // A build of the source running now may have read past the rows the
    // write changed: wait for it, then walk again.
    if (this.builds.get(key)?.status === 'running') {
      this.armReconcile(key, Date.now());
      return;
    }
    void this.enqueueReconcile(() => {
      const current = this.registry.byIndexKey(key);
      return current === undefined ? [] : [current];
    }).catch(() => undefined);
  }, wait);
  (timer as { unref?: () => void }).unref?.();
  this.pendingReconciles.set(key, { timer, firstAt });
}

/** Drop the pending reconcile of the source under `key`, if any. */
export function cancelPendingReconcile(this: Pick<KnowledgeIndexingHost, 'pendingReconciles'>, key: string): void {
  const pending = this.pendingReconciles.get(key);
  if (!pending) return;
  clearTimeout(pending.timer);
  this.pendingReconciles.delete(key);
}
