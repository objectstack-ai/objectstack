// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#38660] Record sync, sync state and backlog: the bodies of `recordSources`,
 * `hasDurableSyncState`, `syncStateOf`, `pendingRecordSyncs`, `recordSyncFailure`,
 * `requestSourceReconcile`, `clearRepairedFailures`, `deadLettersOf`,
 * `recordSyncQueued`, `enqueueRecordSync`, `publishRecordSyncs`,
 * `processRecordSync`, `resolveRecordSync`, `coveredByBuild`,
 * `processRecordSyncBatch`, `syncRecordGroup`, `recordSyncWaiting`,
 * `sourceRowCount`, `considerBacklogReconcile`, `syncRows`, `handleRecordUpsert`,
 * `syncRecord`, `syncRow`, `writeSynced`, `reportUnindexable`,
 * `reportWhereUnenforceable`, `serializeRecordSync`, `schemaFor`,
 * `handleRecordDelete`, moved out of `knowledge-service.ts` whole.
 *
 * A MOVE, not a redesign. Each function below is the body of the
 * `KnowledgeService` member of the same name as it stood, re-indented one
 * level and otherwise unedited (a line inside a string or template literal
 * keeps its bytes). The member stays on the class as a one-call stub with its
 * signature, so the published declaration, an instance spy and a subclass
 * override are what they were; the class imports this module as
 * `KnowledgeRecordSyncFacet`. A public member keeps its docblock on the class, the
 * contract; a private member's docblock moved here with its body. The state
 * stays on `KnowledgeService`.
 *
 * A body reaches the service through `this`, typed as the part of
 * {@link KnowledgeRecordSyncHost} it reads: the stub hands it the host the class's static
 * block builds once per service (`knowledge-service-host.ts`), whose methods call the
 * service at call time and whose fields are getters (and a setter for a field
 * a body assigns). A body that reads nothing of the service is called without
 * one. The module imports `knowledge-service.ts` for types only, so the two
 * form no evaluation cycle. `index.ts` re-exports nothing from this module.
 */

import type { IDataEngine, IKnowledgeAdapter } from '@objectstack/spec/contracts';
import type { KnowledgeDocument, KnowledgeSource, ObjectKnowledgeSource } from '@objectstack/spec/ai';
import type { KnowledgeSourceEntry } from './knowledge-source-registry.js';
import {
  type KnowledgeSyncStateReading,
  type KnowledgeSyncStateStore,
  storedBuildMessage,
  syncFailureText,
} from './knowledge-sync-state.js';
import {
  KNOWLEDGE_RECORD_SYNC_QUEUE,
  type KnowledgeRecordSyncBatchItem,
  type KnowledgeRecordSyncBatchResult,
  type KnowledgeRecordSyncMessage,
  type KnowledgeRecordSyncOutcome,
  type KnowledgeRecordSyncReason,
  RECORD_SYNC_BACKLOG_READ_INTERVAL_MS,
  RECORD_SYNC_BACKLOG_RETRY_MAX_MS,
  RECORD_SYNC_BACKLOG_RETRY_MS,
  RECORD_SYNC_BACKLOG_REWALK_MS,
  RECORD_SYNC_BACKLOG_ROW_SHARE,
  RECORD_SYNC_BACKLOG_THRESHOLD,
  RECORD_SYNC_COVER_MARGIN_MS,
  RECORD_SYNC_SOURCE_ROWS_TTL_MS,
  readRecordSyncMessage,
} from './knowledge-record-sync-queue.js';
import {
  DEAD_LETTER_SCAN_MAX,
  type KnowledgeRecordSyncQueueView,
  type RecordSyncGroup,
  chainAfter,
  chainAfterAll,
  describeValue,
  documentIdFor,
  errorText,
  isRecordId,
  objectSourcesFor,
  recordToDocument,
  rereadRow,
  rereadRows,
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
export interface KnowledgeRecordSyncHost {
  readonly adapterFor: KnowledgeService['adapterFor'];
  readonly armReconcile: KnowledgeService['armReconcile'];
  readonly backlogReconciles: KnowledgeService['backlogReconciles'];
  readonly builds: KnowledgeService['builds'];
  readonly buildsStopped: KnowledgeService['buildsStopped'];
  readonly considerBacklogReconcile: KnowledgeService['considerBacklogReconcile'];
  readonly coveredByBuild: KnowledgeService['coveredByBuild'];
  readonly deadLettersOf: KnowledgeService['deadLettersOf'];
  readonly enablementPending: KnowledgeService['enablementPending'];
  readonly enablementWaiters: KnowledgeService['enablementWaiters'];
  readonly enqueueReconcile: KnowledgeService['enqueueReconcile'];
  readonly handed: KnowledgeService['handed'];
  readonly held: KnowledgeService['held'];
  readonly label: KnowledgeService['label'];
  readonly options: KnowledgeService['options'];
  readonly pendingRecordSyncs: KnowledgeService['pendingRecordSyncs'];
  readonly planIndex: KnowledgeService['planIndex'];
  readonly prepareDocuments: KnowledgeService['prepareDocuments'];
  readonly publishRecordSyncs: KnowledgeService['publishRecordSyncs'];
  readonly readTenancyPosture: KnowledgeService['readTenancyPosture'];
  readonly reconcileExclusion: KnowledgeService['reconcileExclusion'];
  recordSyncBacklog: KnowledgeService['recordSyncBacklog'];
  readonly recordSyncPublisher: KnowledgeService['recordSyncPublisher'];
  readonly recordSyncQueueView: KnowledgeService['recordSyncQueueView'];
  readonly recordSyncTails: KnowledgeService['recordSyncTails'];
  readonly recordSyncWaiting: KnowledgeService['recordSyncWaiting'];
  readonly registry: KnowledgeService['registry'];
  readonly reportUnindexable: KnowledgeService['reportUnindexable'];
  readonly reportWhereUnenforceable: KnowledgeService['reportWhereUnenforceable'];
  readonly requestSourceReconcile: KnowledgeService['requestSourceReconcile'];
  readonly requireEntry: KnowledgeService['requireEntry'];
  readonly resolveRecordSync: KnowledgeService['resolveRecordSync'];
  readonly schemaFor: KnowledgeService['schemaFor'];
  readonly serializeRecordSync: KnowledgeService['serializeRecordSync'];
  readonly sourceRowCount: KnowledgeService['sourceRowCount'];
  readonly sourceRows: KnowledgeService['sourceRows'];
  readonly sourcesForObject: KnowledgeService['sourcesForObject'];
  readonly storedCounts: KnowledgeService['storedCounts'];
  readonly syncRecord: KnowledgeService['syncRecord'];
  readonly syncRecordGroup: KnowledgeService['syncRecordGroup'];
  readonly syncRow: KnowledgeService['syncRow'];
  readonly syncRows: KnowledgeService['syncRows'];
  readonly syncStateIdentity: KnowledgeService['syncStateIdentity'];
  readonly syncStateRecorded: KnowledgeService['syncStateRecorded'];
  readonly syncStateTails: KnowledgeService['syncStateTails'];
  readonly syncStateWriteFailed: KnowledgeService['syncStateWriteFailed'];
  readonly whereUnenforceableReported: KnowledgeService['whereUnenforceableReported'];
  readonly writeSynced: KnowledgeService['writeSynced'];
}

/** The body of {@link KnowledgeService.recordSources}; the member's docblock there is its contract. */
export async function recordSources(
  this: Pick<
    KnowledgeRecordSyncHost,
    'options' | 'registry' | 'syncStateIdentity' | 'syncStateRecorded' | 'syncStateTails' | 'syncStateWriteFailed'
  >,
): Promise<void> {
  const store = this.options.syncState;
  if (!store) return;
  for (const { key } of this.registry.entries()) {
    await chainAfter(this.syncStateTails, key, async () => {
      // Read at its turn: the source may have been registered again, or removed, since the list was read.
      const entry = this.registry.byIndexKey(key);
      if (!entry) return;
      const { label } = entry.authored;
      if (this.syncStateRecorded.get(key) === label) return;
      try {
        await store.ensure(this.syncStateIdentity(entry));
        this.syncStateRecorded.set(key, label);
      } catch (err) {
        this.syncStateWriteFailed(`the sync-state row of source '${entry.face}' could not be written`, err);
      }
    });
  }
}

/** The body of {@link KnowledgeService.hasDurableSyncState}; the member's docblock there is its contract. */
export function hasDurableSyncState(this: Pick<KnowledgeRecordSyncHost, 'options'>): boolean {
  return this.options.syncState !== undefined;
}

/** The body of {@link KnowledgeService.syncStateOf}; the member's docblock there is its contract. */
export async function syncStateOf(
  this: Pick<KnowledgeRecordSyncHost, 'builds' | 'options' | 'requireEntry' | 'storedCounts'>,
  sourceId: string,
): Promise<KnowledgeSyncStateReading> {
  const entry = this.requireEntry(sourceId);
  const store = this.options.syncState;
  if (store) {
    const state = await store.read(entry.key);
    // [#38489] A store that keeps no backlog answers none.
    return { build: state?.build ?? null, failures: state?.failures ?? { count: 0 }, backlog: state?.backlog ?? { count: 0 } };
  }
  const record = this.builds.get(entry.key);
  if (!record || record.status === 'not-run') return { build: null, failures: { count: 0 }, backlog: { count: 0 } };
  const counts = this.storedCounts(record);
  return {
    build: {
      trigger: record.trigger,
      status: record.status,
      startedAt: record.startedAt,
      ...(record.finishedAt === undefined ? {} : { finishedAt: record.finishedAt }),
      counts,
      ...(record.status === 'running' ? {} : { message: storedBuildMessage({ status: record.status, counts }) }),
    },
    failures: { count: 0 },
    backlog: { count: 0 },
  };
}

/** The body of {@link KnowledgeService.pendingRecordSyncs}; the member's docblock there is its contract. */
export async function pendingRecordSyncs(
  this: Pick<KnowledgeRecordSyncHost, 'recordSyncQueueView'>,
): Promise<number | undefined> {
  const view = this.recordSyncQueueView;
  if (!view || typeof view.getQueueSize !== 'function') return undefined;
  return view.getQueueSize(KNOWLEDGE_RECORD_SYNC_QUEUE);
}

/** The body of {@link KnowledgeService.recordSyncFailure}; the member's docblock there is its contract. */
export async function recordSyncFailure(
  this: Pick<
    KnowledgeRecordSyncHost,
    'options' | 'registry' | 'requestSourceReconcile' | 'syncStateIdentity' | 'syncStateWriteFailed'
  >,
  data: unknown,
  err: unknown,
  attempts: { attempt: number; maxAttempts: number; publishedAt?: number },
): Promise<void> {
  // [#38489] A dead letter is settled: it leaves its source's backlog.
  syncBacklogOf(this).settled(data, attempts.publishedAt);
  const message = readRecordSyncMessage(data);
  if (!message) return;
  const entry = this.registry.byIndexKey(message.source);
  const store = this.options.syncState;
  if (!entry || !store) return;
  let written: Awaited<ReturnType<KnowledgeSyncStateStore['addFailure']>>;
  try {
    written = await store.addFailure(
      this.syncStateIdentity(entry),
      new Date().toISOString(),
      syncFailureText(message.recordId, attempts.attempt, attempts.maxAttempts, err),
    );
  } catch (writeErr) {
    this.syncStateWriteFailed(`a failed sync of source '${entry.face}' was not counted`, writeErr);
    return;
  }
  if (written.first) this.requestSourceReconcile(entry);
}

/** Ask for a reconcile of one source, as a predicate write does ({@link requestReconcile}). */
export function requestSourceReconcile(
  this: Pick<KnowledgeRecordSyncHost, 'armReconcile' | 'buildsStopped' | 'options' | 'reconcileExclusion'>,
  entry: KnowledgeSourceEntry,
): void {
  if (this.buildsStopped || this.reconcileExclusion(entry) !== undefined) return;
  this.armReconcile(entry.key, Date.now());
  this.options.logger?.info?.(
    `[knowledge] source '${entry.face}' has its first failed sync: a reconcile of it is asked for, and starts once ` +
      'the quiet period passes.',
  );
}

/**
 * After a reconcile of `entry` that completed: clear the failures that
 * failed before its walk began (`walkStartedAt`), and remove their dead
 * letters from the queue. The walk re-read every row, so they are repaired
 * or no longer apply. A dead letter that failed during the walk stays, and
 * is still counted. Read from the queue's dead letters where syncs run
 * through it; where they do not, the failures are cleared only when the
 * newest of them came before the walk. Never throws.
 */
export async function clearRepairedFailures(
  this: Pick<KnowledgeRecordSyncHost, 'deadLettersOf' | 'options' | 'recordSyncQueueView' | 'syncStateWriteFailed'>,
  entry: KnowledgeSourceEntry,
  walkStartedAt: string,
): Promise<void> {
  const store = this.options.syncState;
  if (!store) return;
  const walkStart = Date.parse(walkStartedAt);
  const view = this.recordSyncQueueView;
  try {
    for (let attempt = 0; attempt < 4; attempt++) {
      const state = await store.read(entry.key);
      if (!state) return;
      let remaining: string[] | undefined;
      if (view && typeof view.listFailed === 'function') {
        const letters = await this.deadLettersOf(entry.key, view);
        const repaired = letters.filter((l) => l.at < walkStart);
        if (typeof view.purgeFailed === 'function') {
          for (const letter of repaired) {
            try {
              await view.purgeFailed(letter.id);
            } catch (err) {
              this.options.logger?.warn?.(
                `[knowledge] source '${entry.face}': the repaired dead letter '${letter.id}' could not be removed ` +
                  `from queue '${KNOWLEDGE_RECORD_SYNC_QUEUE}' (${errorText(err)}); it stays listed there.`,
              );
            }
          }
        }
        remaining = letters.filter((l) => l.at >= walkStart).map((l) => new Date(l.at).toISOString()).sort();
      } else {
        const last = state.failures.lastFailedAt === undefined ? NaN : Date.parse(state.failures.lastFailedAt);
        if (state.failures.count === 0 || !(last < walkStart)) return;
        remaining = [];
      }
      if (remaining.length === 0 && state.failures.count === 0) return;
      const landed = await store.setFailures(entry.key, state.failureCountStored, remaining.length === 0
        ? { count: 0 }
        : {
          count: remaining.length,
          firstFailedAt: remaining[0],
          ...(state.failures.lastFailedAt === undefined ? {} : { lastFailedAt: state.failures.lastFailedAt }),
          ...(state.failures.lastError === undefined ? {} : { lastError: state.failures.lastError }),
        });
      if (landed) {
        this.options.logger?.info?.(
          `[knowledge] source '${entry.face}': the reconcile repaired the syncs that failed before it began; ` +
            `${remaining.length} failed during it and stay counted.`,
        );
        return;
      }
      // A failure was counted meanwhile: read again.
    }
  } catch (err) {
    this.syncStateWriteFailed(`the failures the reconcile of source '${entry.face}' repaired were not cleared`, err);
  }
}

/**
 * Every dead letter on the record-sync queue that names the source under
 * `key`, with when it failed, once each.
 *
 * Filtered here, not in the queue: `IQueueService.listFailed` takes a queue
 * name and a page and no predicate, so no query can name the source. The
 * pages are read by offset while letters may arrive, so a letter can be read
 * on two pages; it is kept once, by its id.
 */
export async function deadLettersOf(
  key: string,
  view: KnowledgeRecordSyncQueueView,
): Promise<Array<{ id: string; at: number }>> {
  const byId = new Map<string, number>();
  const page = 500;
  for (let offset = 0; offset < DEAD_LETTER_SCAN_MAX; offset += page) {
    const letters = await view.listFailed!(KNOWLEDGE_RECORD_SYNC_QUEUE, { limit: page, offset });
    for (const letter of letters) {
      const named = readRecordSyncMessage(letter.data)?.source ?? (letter.metadata as { source?: unknown } | undefined)?.source;
      if (named !== key || byId.has(letter.id)) continue;
      const at = Date.parse(String(letter.completedAt ?? letter.updatedAt ?? letter.createdAt));
      byId.set(letter.id, Number.isNaN(at) ? 0 : at);
    }
    if (letters.length < page) break;
  }
  return [...byId].map(([id, at]) => ({ id, at }));
}

/** The body of {@link KnowledgeService.recordSyncQueued}; the member's docblock there is its contract. */
export function recordSyncQueued(this: Pick<KnowledgeRecordSyncHost, 'recordSyncPublisher'>): boolean {
  return this.recordSyncPublisher !== undefined;
}

/** The body of {@link KnowledgeService.enqueueRecordSync}; the member's docblock there is its contract. */
export function enqueueRecordSync(
  this: Pick<KnowledgeRecordSyncHost, 'held' | 'publishRecordSyncs' | 'sourcesForObject'>,
  object: string,
  recordId: string | number,
  reason: KnowledgeRecordSyncReason = 'event',
): void {
  if (!isRecordId(recordId) || this.held) return;
  const sources = this.sourcesForObject(object);
  if (sources.length === 0) return;
  this.publishRecordSyncs(sources, object, String(recordId), reason);
}

/**
 * Publish one record-sync message per source in `sources`, once the unit
 * open here commits ({@link enqueueRecordSync}). `onFailed` runs for each
 * message that could not be published.
 */
export function publishRecordSyncs(
  this: Pick<KnowledgeRecordSyncHost, 'label' | 'options' | 'recordSyncPublisher' | 'syncStateWriteFailed'>,
  sources: KnowledgeSource[],
  object: string,
  recordId: string,
  reason: KnowledgeRecordSyncReason,
  onFailed?: () => void,
): void {
  const publish = this.recordSyncPublisher;
  if (!publish) return;
  const send = (): void => {
    for (const source of sources) {
      const message: KnowledgeRecordSyncMessage = { source: source.name, object, recordId, reason };
      void Promise.resolve()
        // [#38489] Counted into the source's backlog once the queue took it.
        .then(() => syncBacklogOf(this).countPublish(source.name, () => publish(message)))
        .catch((err: unknown) => {
          onFailed?.();
          const report =
            `[knowledge] the sync of record '${recordId}' of source '${this.label(source)}' could not be queued ` +
            `(${errorText(err)}): the write stands, and the record's document stays as it was until the record's ` +
            'next save, a search that finds it stale, or the reconcile.';
          if (this.options.logger?.error) this.options.logger.error(report);
          else this.options.logger?.warn?.(report);
        });
    }
  };
  const engine = this.options.dataEngine as { runAfterOpenUnitsCommit?(body: () => void): void } | undefined;
  if (typeof engine?.runAfterOpenUnitsCommit === 'function') engine.runAfterOpenUnitsCommit(send);
  else send();
}

/**
 * [#38479, ADR-0161 K8] A service the runtime composed is neither held nor
 * enabled until the boot reads it at `kernel:bootstrapped`
 * (`KnowledgeService.settleEnablement`), and a record write can land before
 * that: a seed, or a package's sample data. A record sync that arrives in that
 * window waits for the reading and calls no store meanwhile; once it is read,
 * held completes the sync without one and enabled runs it as ever. The answer
 * is `undefined` when there is nothing to wait for: a service a host mounts
 * itself, and one whose reading is settled. Otherwise it resolves `true` once
 * the reading is taken, or `false` when the service stops first
 * (`KnowledgeService.stopBuilds`, a boot that failed before the reading), so a
 * stopping worker never waits on a reading that will not come. [#39421] The
 * worker's message is then RELEASED, not completed: the per-message path
 * throws {@link stoppedBeforeReadingError} and the batch path answers it for
 * each message, so the queue retries the message on its backoff (a later boot
 * reads the service) and, once its attempts are spent, keeps it as a dead
 * letter; none leaves its source's backlog. An inline sync has no queue to
 * release to, and is dropped without one.
 */
function enablementSettled(
  host: Pick<KnowledgeRecordSyncHost, 'buildsStopped' | 'enablementPending' | 'enablementWaiters'>,
): Promise<boolean> | undefined {
  if (!host.enablementPending) return undefined;
  if (host.buildsStopped) return Promise.resolve(false);
  return new Promise<boolean>((wake) => host.enablementWaiters.push(wake));
}

/**
 * [#39421] What a record-sync message the worker took before the boot's
 * enablement reading answers when the service stopped first: ADR-0112
 * `SERVICE_UNAVAILABLE` (503), so the queue retries it rather than completing
 * it unsynced ({@link enablementSettled}).
 */
function stoppedBeforeReadingError(): Error {
  return Object.assign(
    new Error(
      '[knowledge] the knowledge service stopped before the boot read whether it is enabled, so this record sync ' +
        'did not run; the queue retries it at a later boot.',
    ),
    { code: 'SERVICE_UNAVAILABLE', status: 503 },
  );
}

/** The body of {@link KnowledgeService.processRecordSync}; the member's docblock there is its contract. */
export async function processRecordSync(
  this: Pick<
    KnowledgeRecordSyncHost,
    'adapterFor' | 'buildsStopped' | 'enablementPending' | 'enablementWaiters' | 'recordSyncTails' |
    'options' | 'resolveRecordSync' | 'syncRow' | 'syncStateWriteFailed'
  >,
  data: unknown,
  publishedAt?: number,
): Promise<KnowledgeRecordSyncOutcome> {
  const outcome = await syncOneMessage.call(this, data, publishedAt);
  // [#38489] Answered, so completed: it leaves its source's backlog. A throw is retried, not settled.
  syncBacklogOf(this).settled(data, publishedAt);
  return outcome;
}

/** {@link processRecordSync} up to its answer. */
async function syncOneMessage(
  this: Pick<
    KnowledgeRecordSyncHost,
    'adapterFor' | 'buildsStopped' | 'enablementPending' | 'enablementWaiters' | 'recordSyncTails' |
    'resolveRecordSync' | 'syncRow'
  >,
  data: unknown,
  publishedAt?: number,
): Promise<KnowledgeRecordSyncOutcome> {
  // [#38479] The worker may take a message before the boot's reading: it
  // waits for it, so a held deployment calls no store for it. [#39421] A
  // service that stopped first releases the message to the queue's retry.
  if ((await enablementSettled(this)) === false) throw stoppedBeforeReadingError();
  const resolved = this.resolveRecordSync(data, publishedAt);
  if ('outcome' in resolved) return resolved.outcome;
  const { source, message, engine } = resolved;
  // The source's adapter is resolved now ({@link adapterFor}): the one it
  // names, else the deployment's store, else the only one registered. Where
  // none can be resolved it throws its coded refusal — the named adapter is
  // not mounted, no adapter is mounted (`503 SERVICE_UNAVAILABLE`), or
  // several are and none is the deployment's (`400 VALIDATION_ERROR`) — so
  // the message is retried: a store that registers late is met by a later
  // attempt, and one that never does leaves a dead letter naming the source
  // and the record.
  const adapter = this.adapterFor(source);
  await chainAfter(this.recordSyncTails, documentIdFor(source.name, message.recordId), () =>
    this.syncRow(source, adapter, message.object, message.recordId, engine),
  );
  return 'synced';
}

/**
 * What every record-sync message is checked for before its row is read,
 * on both of the worker's paths ({@link processRecordSync},
 * {@link processRecordSyncBatch}): an outcome that completes it without a
 * sync — not a record-sync message, the service held, its source gone, its object no longer
 * synced on record change, no data engine to re-read the row, or covered
 * by a complete build that purged and began after it was published
 * ({@link coveredByBuild}) — or the source,
 * the message and the engine to sync it with.
 */
export function resolveRecordSync(
  this: Pick<KnowledgeRecordSyncHost, 'coveredByBuild' | 'handed' | 'held' | 'label' | 'options'>,
  data: unknown,
  publishedAt: number | undefined,
): | { outcome: KnowledgeRecordSyncOutcome }
    | { source: KnowledgeSource; message: KnowledgeRecordSyncMessage; engine: IDataEngine } {
  const message = readRecordSyncMessage(data);
  if (!message) {
    this.options.logger?.warn?.(
      `[knowledge] a message on the record-sync queue is not a record-sync message (${describeValue(data)}); completed without a sync.`,
    );
    return { outcome: 'malformed' };
  }
  // Held (ADR-0161 K8, ruling 7248214179): completed without a sync, and no
  // store is called, on the per-message and the batch path alike.
  if (this.held) return { outcome: 'not-synced' };
  const source = this.handed(message.source);
  if (!source) {
    this.options.logger?.debug?.(
      `[knowledge] record sync of '${message.recordId}' skipped: source '${message.source}' is no longer registered.`,
    );
    return { outcome: 'source-gone' };
  }
  if (objectSourcesFor([source], message.object).length === 0) return { outcome: 'not-synced' };
  const engine = this.options.dataEngine;
  if (!engine) {
    this.options.logger?.warn?.(
      `[knowledge] record sync of '${message.recordId}' for source '${this.label(source)}' skipped: no data engine is ` +
        'bound to re-read the row.',
    );
    return { outcome: 'not-synced' };
  }
  if (this.coveredByBuild(source.name, publishedAt)) return { outcome: 'covered' };
  return { source, message, engine };
}

/**
 * [#38413] Whether a complete build of the source under `key` already did
 * what a message published at `publishedAt` asks for, so the message can
 * complete without a read. All of these must hold:
 *
 * - the source's last build on this node finished `done` and its PURGE RAN
 *   (`result.purged` is a number). The walk writes the document of every
 *   row it reads and the purge deletes the document of every row it did
 *   not, so a message for a deleted row, or for a row that left `where`, is
 *   covered only by a build that purged. A build that ends `done` with
 *   `purged: null` (an adapter without `listDocuments`, or a listing that
 *   failed and the walk went on) deleted nothing, and covers nothing;
 * - the reconcile walks the source ({@link reconcileExclusion}): a source
 *   whose index an external indexer owns, or whose store lists nothing, is
 *   never covered;
 * - the build began at least {@link RECORD_SYNC_COVER_MARGIN_MS} after
 *   `publishedAt`. A message is published once its write committed, and
 *   the walk reads every row after it starts.
 *
 * A build running now, or one that did not finish, covers nothing.
 */
export function coveredByBuild(
  this: Pick<KnowledgeRecordSyncHost, 'builds' | 'reconcileExclusion' | 'registry'>,
  key: string,
  publishedAt: number | undefined,
): boolean {
  if (publishedAt === undefined || !Number.isFinite(publishedAt)) return false;
  const build = this.builds.get(key);
  if (build?.status !== 'done' || typeof build.result?.purged !== 'number' || build.result.ok === false) return false;
  const entry = this.registry.byIndexKey(key);
  if (!entry || this.reconcileExclusion(entry) !== undefined) return false;
  const startedAt = Date.parse(build.startedAt);
  return Number.isFinite(startedAt) && publishedAt < startedAt - RECORD_SYNC_COVER_MARGIN_MS;
}

/** The body of {@link KnowledgeService.processRecordSyncBatch}; the member's docblock there is its contract. */
export async function processRecordSyncBatch(
  this: Pick<
    KnowledgeRecordSyncHost,
    'buildsStopped' | 'considerBacklogReconcile' | 'enablementPending' | 'enablementWaiters' | 'resolveRecordSync' |
    'options' | 'syncRecordGroup' | 'syncStateWriteFailed'
  >,
  batch: readonly KnowledgeRecordSyncBatchItem[],
): Promise<KnowledgeRecordSyncBatchResult[]> {
  const results = await syncBatch.call(this, batch);
  // [#38489] Each message answered with an outcome completes: it leaves its source's backlog.
  results.forEach((result, index) => {
    if (result?.ok) syncBacklogOf(this).settled(batch[index]?.data, batch[index]?.publishedAt);
  });
  return results;
}

/** {@link processRecordSyncBatch} up to its answer. */
async function syncBatch(
  this: Pick<
    KnowledgeRecordSyncHost,
    'buildsStopped' | 'considerBacklogReconcile' | 'enablementPending' | 'enablementWaiters' | 'resolveRecordSync' |
    'syncRecordGroup'
  >,
  batch: readonly KnowledgeRecordSyncBatchItem[],
): Promise<KnowledgeRecordSyncBatchResult[]> {
  // [#38479, #39421] As on the per-message path: a batch taken before the
  // boot's reading waits for it, and is released if the service stops first.
  if ((await enablementSettled(this)) === false) return batch.map(() => ({ ok: false, error: stoppedBeforeReadingError() }));
  const results: KnowledgeRecordSyncBatchResult[] = new Array(batch.length);
  const groups = new Map<string, RecordSyncGroup>();
  batch.forEach((item, index) => {
    const resolved = this.resolveRecordSync(item?.data, item?.publishedAt);
    if ('outcome' in resolved) {
      results[index] = { ok: true, outcome: resolved.outcome };
      return;
    }
    const key = JSON.stringify([resolved.source.name, resolved.message.object]);
    let group = groups.get(key);
    if (!group) {
      group = { source: resolved.source, object: resolved.message.object, engine: resolved.engine, items: [] };
      groups.set(key, group);
    }
    group.items.push({ index, recordId: resolved.message.recordId, publishedAt: item.publishedAt });
  });
  for (const group of groups.values()) {
    await this.considerBacklogReconcile(group, batch.length);
  }
  for (const group of groups.values()) {
    try {
      await this.syncRecordGroup(group, results);
    } catch (err) {
      for (const item of group.items) results[item.index] ??= { ok: false, error: err };
    }
  }
  return results;
}

/** One group of {@link processRecordSyncBatch}: writes each of its items' result. */
export async function syncRecordGroup(
  this: Pick<
    KnowledgeRecordSyncHost,
    'adapterFor' | 'coveredByBuild' | 'label' | 'options' | 'recordSyncTails' | 'syncRow' | 'syncRows'
  >,
  group: RecordSyncGroup,
  results: KnowledgeRecordSyncBatchResult[],
): Promise<void> {
  const { source, object, engine } = group;
  let adapter: IKnowledgeAdapter;
  try {
    adapter = this.adapterFor(source);
  } catch (err) {
    for (const item of group.items) results[item.index] = { ok: false, error: err };
    return;
  }
  const open: RecordSyncGroup['items'] = [];
  for (const item of group.items) {
    if (this.coveredByBuild(source.name, item.publishedAt)) results[item.index] = { ok: true, outcome: 'covered' };
    else open.push(item);
  }
  if (open.length === 0) return;
  const recordIds = [...new Set(open.map((item) => item.recordId))];
  const failures = new Map<string, unknown>();
  await chainAfterAll(this.recordSyncTails, recordIds.map((id) => documentIdFor(source.name, id)), async () => {
    if (recordIds.length > 1) {
      try {
        await this.syncRows(source, adapter, object, recordIds, engine);
        return;
      } catch (err) {
        this.options.logger?.warn?.(
          `[knowledge] a batch of ${recordIds.length} record syncs of source '${this.label(source)}' failed (${errorText(err)}); ` +
            'syncing them one by one, so a record that cannot be synced fails alone.',
        );
      }
    }
    for (const recordId of recordIds) {
      try {
        await this.syncRow(source, adapter, object, recordId, engine);
      } catch (err) {
        failures.set(recordId, err);
      }
    }
  });
  for (const item of open) {
    results[item.index] = failures.has(item.recordId)
      ? { ok: false, error: failures.get(item.recordId) }
      : { ok: true, outcome: 'synced' };
  }
}

/**
 * [#38413] The record-sync queue's waiting count (`getQueueSize`), read at
 * most once per {@link RECORD_SYNC_BACKLOG_READ_INTERVAL_MS}. `undefined`
 * when the queue cannot count or the count failed.
 */
export async function recordSyncWaiting(
  this: Pick<KnowledgeRecordSyncHost, 'pendingRecordSyncs' | 'recordSyncBacklog'>,
): Promise<number | undefined> {
  const now = Date.now();
  const last = this.recordSyncBacklog;
  if (last && now - last.at < RECORD_SYNC_BACKLOG_READ_INTERVAL_MS) return last.waiting;
  let waiting: number | undefined;
  try {
    waiting = await this.pendingRecordSyncs();
  } catch {
    waiting = undefined;
  }
  this.recordSyncBacklog = { at: now, waiting };
  return waiting;
}

/**
 * [#38413] The rows of the source under `key` (its `where`, counted as the
 * system identity), kept for {@link RECORD_SYNC_SOURCE_ROWS_TTL_MS}.
 * `undefined` when the count failed.
 */
export async function sourceRowCount(
  this: Pick<KnowledgeRecordSyncHost, 'sourceRows'>,
  key: string,
  objSource: ObjectKnowledgeSource,
  engine: IDataEngine,
): Promise<number | undefined> {
  const now = Date.now();
  const last = this.sourceRows.get(key);
  if (last && now - last.at < RECORD_SYNC_SOURCE_ROWS_TTL_MS) return last.rows;
  let rows: number | undefined;
  try {
    const counted = await engine.count(objSource.object, { where: objSource.where }, { context: systemContext() });
    rows = typeof counted === 'number' && Number.isFinite(counted) ? counted : undefined;
  } catch {
    rows = undefined;
  }
  this.sourceRows.set(key, { at: now, rows });
  return rows;
}

/**
 * [#38413] Ask 2 of the batch path: schedule one reconcile of the group's
 * source when its backlog is large enough that a walk beside the drain
 * pays. The source's backlog is estimated as the queue's waiting count
 * times the group's share of the batch in hand (the batch is the head of
 * the queue). A reconcile is scheduled when that estimate reaches both
 * {@link RECORD_SYNC_BACKLOG_THRESHOLD} and
 * {@link RECORD_SYNC_BACKLOG_ROW_SHARE} of the source's rows, no backlog
 * reconcile of the source is running, and the source is past its wait:
 * {@link RECORD_SYNC_BACKLOG_REWALK_MS} after one that ended `done`, or a
 * backoff from {@link RECORD_SYNC_BACKLOG_RETRY_MS} doubling to
 * {@link RECORD_SYNC_BACKLOG_RETRY_MAX_MS} after one that did not.
 *
 * It is scheduled, never awaited: the batch, and every other source's
 * syncs, go on while it walks, and the messages its build covers
 * ({@link coveredByBuild}) complete without a read once it ends. A source
 * the reconcile does not walk ({@link reconcileExclusion}) is never
 * scheduled. Never rejects.
 *
 * [#38591] Where the estimate is no larger than the source's rows (a bulk
 * import or update: about one message per record), the walk is deferred
 * until the backlog has drained ({@link backlogDrained}): the drain embeds
 * and writes each of those records once, and the walk then writes only the
 * rows no message reached. Only a backlog that outnumbers the source's rows
 * is walked beside the drain.
 */
export async function considerBacklogReconcile(
  this: Pick<
    KnowledgeRecordSyncHost,
    'backlogReconciles' | 'builds' | 'buildsStopped' | 'enqueueReconcile' | 'held' | 'options' |
    'pendingRecordSyncs' | 'reconcileExclusion' | 'recordSyncWaiting' | 'registry' | 'sourceRowCount'
  >,
  group: RecordSyncGroup,
  batchLength: number,
): Promise<void> {
  const key = group.source.name;
  const objSource = group.source.source;
  if (objSource.kind !== 'object' || batchLength <= 0) return;
  const entry = this.registry.byIndexKey(key);
  if (!entry || this.buildsStopped || this.held || this.reconcileExclusion(entry) !== undefined) return;
  const state = this.backlogReconciles.get(key);
  if (state && (state.running || Date.now() < state.notBefore)) return;
  const waiting = await this.recordSyncWaiting();
  if (waiting === undefined) return;
  const estimate = Math.round((waiting * group.items.length) / batchLength);
  if (estimate < RECORD_SYNC_BACKLOG_THRESHOLD) return;
  const rows = await this.sourceRowCount(key, objSource, group.engine);
  if (rows === undefined || estimate < rows * RECORD_SYNC_BACKLOG_ROW_SHARE) return;

  const next = { running: true, notBefore: Number.POSITIVE_INFINITY, failures: state?.failures ?? 0 };
  this.backlogReconciles.set(key, next);
  // [#38591] A backlog no larger than the source's rows (a bulk import, a bulk
  // update) is about one message per record, so the drain already embeds each
  // of them once, and a walk beside it would embed the same records again: it
  // could cover only the messages published RECORD_SYNC_COVER_MARGIN_MS before
  // it began, and the drain syncs every message it takes while the walk runs.
  // So the walk waits until the backlog has drained, and then writes only the
  // rows no message reached (the walk skips a document the drain already wrote
  // unchanged). A backlog that outnumbers the rows (repeated saves, rows that
  // left `where` or were deleted) is walked beside the drain, as before: one
  // walk is cheaper than its messages, and it covers them.
  const deferred = estimate <= rows;
  this.options.logger?.info?.(
    deferred
      ? `[knowledge] source '${entry.face}': about ${estimate} record syncs are waiting for its ${rows} row(s), so one ` +
        'reconcile of the source is scheduled for when they have drained: they sync those records meanwhile, and the ' +
        'reconcile then writes only the rows no record sync reached.'
      : `[knowledge] source '${entry.face}': about ${estimate} record syncs are waiting for its ${rows} row(s), so one ` +
        'reconcile of the source is scheduled; record syncs go on meanwhile, and those it covers complete without a ' +
        'read once it ends.',
  );
  const share = group.items.length / batchLength;
  const ready = deferred ? backlogDrained.call(this, key, share) : Promise.resolve(true);
  void ready.then(async (walk) => {
    if (!walk) {
      // Stopped, held, or the source is gone or no longer walked: nothing
      // ran, so a later backlog may ask again at once.
      next.running = false;
      next.notBefore = Date.now();
      return;
    }
    await this.enqueueReconcile(() => {
      const current = this.registry.byIndexKey(key);
      return current === undefined ? [] : [current];
    }).then(() => undefined, () => undefined);
    next.running = false;
    const build = this.builds.get(key);
    if (build?.status === 'done' && typeof build.result?.purged === 'number') {
      next.failures = 0;
      next.notBefore = Date.now() + RECORD_SYNC_BACKLOG_REWALK_MS;
      return;
    }
    next.failures++;
    const wait = Math.min(RECORD_SYNC_BACKLOG_RETRY_MS * 2 ** (next.failures - 1), RECORD_SYNC_BACKLOG_RETRY_MAX_MS);
    next.notBefore = Date.now() + wait;
    this.options.logger?.warn?.(
      `[knowledge] source '${entry.face}': the reconcile scheduled for its record-sync backlog ended ` +
        `${build?.status ?? 'without a build'}${build?.status === 'done' ? ' with no purge' : ''}, so its record syncs are ` +
        `drained one by one; another is not scheduled for ${Math.round(wait / 60_000)} min.`,
    );
  });
}

/**
 * [#38591] When the deferred reconcile of {@link considerBacklogReconcile}
 * may walk the source under `key`: `true` once its record-sync backlog has
 * drained, that is once the queue's waiting count (read afresh every
 * {@link RECORD_SYNC_BACKLOG_READ_INTERVAL_MS}), times `share`, the source's
 * share of the batch that scheduled the reconcile, is under one message. A
 * count that fails is read as not drained. A queue that does not drain within
 * {@link RECORD_SYNC_BACKLOG_RETRY_MAX_MS} (other sources' syncs keep it
 * busy) cannot hold the walk off for good: it answers `true` then. `false`,
 * and nothing is walked, once builds are stopped, the service is held, or
 * the source is gone or no longer walked. Never rejects.
 */
export function backlogDrained(
  this: Pick<
    KnowledgeRecordSyncHost,
    'buildsStopped' | 'held' | 'options' | 'pendingRecordSyncs' | 'reconcileExclusion' | 'registry'
  >,
  key: string,
  share: number,
): Promise<boolean> {
  const until = Date.now() + RECORD_SYNC_BACKLOG_RETRY_MAX_MS;
  return new Promise<boolean>((resolve) => {
    const wait = (): void => {
      const timer = setTimeout(() => { void check(); }, RECORD_SYNC_BACKLOG_READ_INTERVAL_MS);
      (timer as { unref?: () => void }).unref?.();
    };
    const check = async (): Promise<void> => {
      try {
        const entry = this.registry.byIndexKey(key);
        if (!entry || this.buildsStopped || this.held || this.reconcileExclusion(entry) !== undefined) {
          resolve(false);
          return;
        }
        let waiting: number | undefined;
        try {
          waiting = await this.pendingRecordSyncs();
        } catch {
          waiting = undefined;
        }
        if (waiting !== undefined && waiting * share < 1) {
          resolve(true);
          return;
        }
        if (Date.now() >= until) {
          this.options.logger?.info?.(
            `[knowledge] source '${entry.face}': the record-sync queue has not drained in ` +
              `${Math.round(RECORD_SYNC_BACKLOG_RETRY_MAX_MS / 60_000)} min, so the reconcile scheduled for its backlog ` +
              'starts now, beside the record syncs still waiting.',
          );
          resolve(true);
          return;
        }
        wait();
      } catch {
        resolve(false);
      }
    };
    wait();
  });
}

/**
 * [#38413] The batch twin of {@link syncRow}: re-read the rows `recordIds`
 * name under the source's `where` as the system identity, in one read
 * ({@link rereadRows}), write the documents of the rows that came back in
 * one `upsert` and delete those of the ids no row matched in one `delete`,
 * under one index plan. A document the split cannot index is removed and
 * reported, as {@link writeSynced} does. Throws what the re-read, a
 * document build, the split, the embedding call or the store throws.
 */
export async function syncRows(
  this: Pick<
    KnowledgeRecordSyncHost,
    'planIndex' | 'prepareDocuments' | 'readTenancyPosture' | 'reportUnindexable' | 'schemaFor'
  >,
  source: KnowledgeSource,
  adapter: IKnowledgeAdapter,
  object: string,
  recordIds: string[],
  engine: IDataEngine,
): Promise<void> {
  const objSource = source.source;
  const rows = await rereadRows(engine, objSource, recordIds);
  const byId = new Map<string, Record<string, unknown>>();
  for (const row of rows) if (isRecordId(row.id)) byId.set(String(row.id), row);
  const schema = this.schemaFor(object);
  const posture = await this.readTenancyPosture();
  const docs: KnowledgeDocument[] = [];
  const gone: string[] = [];
  const recordOf = new Map<string, string>();
  for (const recordId of recordIds) {
    const row = byId.get(recordId);
    if (row) {
      const doc = recordToDocument(source, objSource, row, schema, posture);
      recordOf.set(doc.id, recordId);
      docs.push(doc);
    } else {
      gone.push(documentIdFor(source.name, recordId));
    }
  }
  const plan = await this.planIndex(source, adapter);
  const ctx = plan.context('event-sync');
  const prepared = this.prepareDocuments(plan, docs);
  if (prepared.ready.length > 0) await adapter.upsert(prepared.ready, ctx);
  const removed = [...gone, ...prepared.failed.map((f) => f.documentId)];
  if (removed.length > 0) await adapter.delete(removed, ctx);
  for (const f of prepared.failed) this.reportUnindexable(source, adapter, f, recordOf.get(f.documentId) ?? f.documentId);
}

/** The body of {@link KnowledgeService.handleRecordUpsert}; the member's docblock there is its contract. */
export async function handleRecordUpsert(
  this: Pick<
    KnowledgeRecordSyncHost,
    'buildsStopped' | 'enablementPending' | 'enablementWaiters' | 'held' | 'options' | 'serializeRecordSync' |
    'sourcesForObject' | 'syncRecord'
  >,
  object: string,
  record: Record<string, unknown>,
): Promise<void> {
  // [#38479] Before the boot's reading the sync is deferred past it and the
  // write is not held up: a write the boot itself awaits (a seed) would
  // otherwise wait for a reading that comes after it.
  const settled = enablementSettled(this);
  if (settled) {
    void settled.then((go) => (go ? handleRecordUpsert.call(this, object, record) : undefined)).catch((err: unknown) => deferredSyncFailed(this, object, err));
    return;
  }
  if (this.held) return;
  const recordId = record.id;
  for (const source of this.sourcesForObject(object)) {
    const sync = (): Promise<void> => this.syncRecord(source, object, recordId, record);
    await (isRecordId(recordId)
      ? this.serializeRecordSync(documentIdFor(source.name, String(recordId)), sync)
      : sync());
  }
}

/**
 * One source's inline sync of one row — see {@link handleRecordUpsert}.
 * Never throws: a failure is one `warn` line.
 */
export async function syncRecord(
  this: Pick<
    KnowledgeRecordSyncHost,
    'adapterFor' | 'label' | 'options' | 'readTenancyPosture' | 'reportWhereUnenforceable' | 'schemaFor' | 'syncRow' |
    'writeSynced'
  >,
  source: KnowledgeSource,
  object: string,
  recordId: unknown,
  payload: Record<string, unknown>,
): Promise<void> {
  const objSource = source.source;
  try {
    const adapter = this.adapterFor(source);
    const engine = this.options.dataEngine;
    if (!engine) {
      if (objSource.where !== undefined) {
        this.reportWhereUnenforceable(source);
        return;
      }
      const doc = recordToDocument(source, objSource, payload, this.schemaFor(object), await this.readTenancyPosture());
      await this.writeSynced(source, adapter, doc, recordId);
      return;
    }
    if (!isRecordId(recordId)) {
      this.options.logger?.warn?.(
        `[knowledge] event-sync skipped for source '${this.label(source)}': the event's record names no id, ` +
          'so the row cannot be re-read against the source.',
      );
      return;
    }
    await this.syncRow(source, adapter, object, recordId, engine);
  } catch (err) {
    this.options.logger?.warn?.(
      `[knowledge] event-sync failed for source '${this.label(source)}': ${(err as Error).message}`,
    );
  }
}

/**
 * THE sync of one row's document, both paths' ({@link syncRecord} inline,
 * {@link processRecordSync} from the queue): re-read the row under the
 * source's `where` as the system identity ({@link rereadRow}) and write its
 * document, or delete the document when no row matches. Throws what the
 * re-read, the split, the embedding call or the store throws.
 */
export async function syncRow(
  this: Pick<KnowledgeRecordSyncHost, 'planIndex' | 'readTenancyPosture' | 'schemaFor' | 'writeSynced'>,
  source: KnowledgeSource,
  adapter: IKnowledgeAdapter,
  object: string,
  recordId: string | number,
  engine: IDataEngine,
): Promise<void> {
  const objSource = source.source;
  const row = await rereadRow(engine, objSource, recordId);
  if (row) {
    const doc = recordToDocument(source, objSource, row, this.schemaFor(object), await this.readTenancyPosture());
    await this.writeSynced(source, adapter, doc, recordId);
  } else {
    const plan = await this.planIndex(source, adapter);
    await adapter.delete([documentIdFor(source.name, String(recordId))], plan.context('event-sync'));
  }
}

/**
 * The event sync's write of one document: split as every path splits
 * ({@link prepareDocuments}) and upserted. A document the split cannot
 * index (a `whole` document over the embedder's budget) is removed from the
 * index and reported at `error`: the write that triggered the sync
 * succeeded and search keeps answering, so nothing else shows that this
 * record is no longer findable.
 */
export async function writeSynced(
  this: Pick<KnowledgeRecordSyncHost, 'planIndex' | 'prepareDocuments' | 'reportUnindexable'>,
  source: KnowledgeSource,
  adapter: IKnowledgeAdapter,
  doc: KnowledgeDocument,
  recordId: unknown,
): Promise<void> {
  const plan = await this.planIndex(source, adapter);
  const ctx = plan.context('event-sync');
  const prepared = this.prepareDocuments(plan, [doc]);
  if (prepared.ready.length > 0) await adapter.upsert(prepared.ready, ctx);
  for (const f of prepared.failed) {
    await adapter.delete([f.documentId], ctx);
    this.reportUnindexable(source, adapter, f, recordId);
  }
}

/** Say, at `error`, that a record's document left the index because its split cannot index it ({@link writeSynced}, {@link syncRows}). */
export function reportUnindexable(
  this: Pick<KnowledgeRecordSyncHost, 'label' | 'options'>,
  source: KnowledgeSource,
  adapter: IKnowledgeAdapter,
  f: { estimate: number; budget: number },
  recordId: unknown,
): void {
  const limit = adapter.embedding?.maxInputTokens;
  const message =
    `[knowledge] record '${String(recordId)}' of source '${this.label(source)}' is no longer in the index and search ` +
      `will not find it: its whole document estimates ${f.estimate} tokens, over the budget of ${f.budget} ` +
      `(80% of the embedder's ${String(limit)}-token input limit), and split 'whole' does not truncate. ` +
      `Fix: give source '${this.label(source)}' split strategy 'recursive' or 'markdown', or shorten the record.`;
  // `warn` is the guaranteed channel when a host injects no `error`.
  const logger = this.options.logger;
  if (logger?.error) logger.error(message);
  else logger?.warn?.(message);
}

/** The no-engine path cannot judge `where`: say so once per source, never once per event. */
export function reportWhereUnenforceable(
  this: Pick<KnowledgeRecordSyncHost, 'label' | 'options' | 'whereUnenforceableReported'>,
  source: KnowledgeSource,
): void {
  if (this.whereUnenforceableReported.has(source.name)) return;
  this.whereUnenforceableReported.add(source.name);
  this.options.logger?.warn?.(
    `[knowledge] source '${this.label(source)}' declares a where filter and no data engine is bound: record events ` +
      'for it are not synced, because the filter cannot be judged without re-reading the row. ' +
      'Bind a data engine (the objectql service) to sync it.',
  );
}

/**
 * Run `task` after every earlier sync of the same document (`key`) has
 * finished — an in-process promise chain per document, dropped once idle.
 * Only the ORDER of syncs is held; each still re-reads the row itself, so a
 * later sync never acts on what an earlier one read. A task that rejects
 * does not break the chain (the sync paths never throw; this is a backstop).
 */
export function serializeRecordSync(
  this: Pick<KnowledgeRecordSyncHost, 'recordSyncTails'>,
  key: string,
  task: () => Promise<void>,
): Promise<void> {
  return chainAfter(this.recordSyncTails, key, task).catch(() => undefined);
}

/**
 * The registered object definition, when the bound engine exposes one
 * (`getSchema` is not on the `IDataEngine` contract; the ObjectQL engine
 * carries it). `undefined` — nothing to withhold by — otherwise.
 */
export function schemaFor(this: Pick<KnowledgeRecordSyncHost, 'options'>, object: string): unknown {
  try {
    return (this.options.dataEngine as { getSchema?: (name: string) => unknown } | undefined)
      ?.getSchema?.(object);
  } catch {
    return undefined;
  }
}

/** A record sync deferred past the boot's reading that failed where nothing awaits it: one `warn` line. */
function deferredSyncFailed(host: Pick<KnowledgeRecordSyncHost, 'options'>, object: string, err: unknown): void {
  host.options.logger?.warn?.(
    `[knowledge] a record sync of object '${object}' deferred past the boot's enablement reading failed: ` +
      `${err instanceof Error ? err.message : String(err)}`,
  );
}

/** The body of {@link KnowledgeService.handleRecordDelete}; the member's docblock there is its contract. */
export async function handleRecordDelete(
  this: Pick<
    KnowledgeRecordSyncHost,
    'adapterFor' | 'buildsStopped' | 'enablementPending' | 'enablementWaiters' | 'held' | 'label' | 'options' | 'planIndex' |
    'serializeRecordSync' | 'sourcesForObject'
  >,
  object: string,
  recordId: string,
): Promise<void> {
  // [#38479] Deferred past the boot's reading, as {@link handleRecordUpsert}.
  const settled = enablementSettled(this);
  if (settled) {
    void settled.then((go) => (go ? handleRecordDelete.call(this, object, recordId) : undefined)).catch((err: unknown) => deferredSyncFailed(this, object, err));
    return;
  }
  if (this.held) return;
  const targets = this.sourcesForObject(object);
  for (const source of targets) {
    const docId = documentIdFor(source.name, recordId);
    await this.serializeRecordSync(docId, async () => {
      try {
        const adapter = this.adapterFor(source);
        await adapter.delete([docId], (await this.planIndex(source, adapter)).context('event-sync'));
      } catch (err) {
        this.options.logger?.warn?.(
          `[knowledge] event-sync delete failed for source '${this.label(source)}': ${(err as Error).message}`,
        );
      }
    });
  }
}
