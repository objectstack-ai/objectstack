// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#38489] Each source's record-sync backlog: the record syncs published and
 * not yet settled, kept on the source's sync-state row (`sync_backlog`,
 * `knowledge-sync-state.ts`), so `index_status`, `os knowledge status` and
 * Setup show how far a source's search is behind while its worker drains.
 *
 * One {@link KnowledgeSyncBacklogCounter} per service, kept beside it, not on
 * it ({@link syncBacklogOf}: `KnowledgeService` is a facade that does not
 * grow). This node's side of
 * the count, in memory until it is written:
 *
 * - a publish counts once the queue took the message
 *   (`KnowledgeService.publishRecordSyncs`), stamped with when its publish
 *   BEGAN, so a publish that straddles a restart of the count is not counted
 *   while its message is (it is the undercount, never the overcount: the
 *   count never goes below zero);
 * - a settle counts when the worker answered the message (an outcome that
 *   completes it, on the per-message and the batch path) or when its last
 *   attempt failed and it is a dead letter (`recordSyncFailure`), with when
 *   the queue says it was published. A message whose attempt fails and is
 *   retried is not settled.
 *
 * The first change after a quiet spell is written at once; changes that come
 * while a write runs, or within {@link SYNC_BACKLOG_FLUSH_MS} of the last
 * one, are written together after it, so a bulk import costs a few writes a
 * second per source, not one per record. A write that fails drops its delta
 * and is reported once (`syncStateWriteFailed`): the count is a display, and
 * the next reconcile that purges restarts it.
 *
 * A reconcile of the source that completed and purged restarts the count at
 * zero from its end ({@link KnowledgeSyncBacklogCounter.reset}). The messages
 * still queued then are not read: those published before the reconcile's walk
 * began complete without a read (`coveredByBuild`) and those published while
 * it walked are synced as ever, and neither is counted again.
 *
 * Nothing here changes what is synced or when.
 */

import type { KnowledgeSyncBacklogDelta, KnowledgeSyncStateStore } from './knowledge-sync-state.js';
import { readRecordSyncMessage } from './knowledge-record-sync-queue.js';
import { knowledgeServiceHost, type KnowledgeServiceHost } from './knowledge-service-host.js';
import type { KnowledgeService } from './knowledge-service.js';

/** The least time between two backlog writes of one node: the most its count lags behind it. */
export const SYNC_BACKLOG_FLUSH_MS = 250;

interface PendingDelta {
  published: number[];
  settled: Array<number | undefined>;
}

/** This node's side of every source's backlog: counted in memory, written to the sync-state row. */
export class KnowledgeSyncBacklogCounter {
  private readonly pending = new Map<string, PendingDelta>();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private writing: Promise<void> | undefined;
  private lastWriteAt = Number.NEGATIVE_INFINITY;

  constructor(
    /** The service's sync-state store; a store without `applyBacklog` keeps no backlog. */
    private readonly store: () => KnowledgeSyncStateStore | undefined,
    /** Report a write that failed (once at `error`, then at `debug`). */
    private readonly failed: (what: string, err: unknown) => void,
    private readonly flushMs: number = SYNC_BACKLOG_FLUSH_MS,
  ) {}

  /** Whether the store keeps a backlog. */
  private get counting(): boolean {
    return typeof this.store()?.applyBacklog === 'function';
  }

  private deltaOf(key: string): PendingDelta {
    let delta = this.pending.get(key);
    if (!delta) {
      delta = { published: [], settled: [] };
      this.pending.set(key, delta);
    }
    return delta;
  }

  /**
   * Run `publish` and count it for the source under `key` once it resolved,
   * stamped with when it began. A publish that rejects counts nothing and
   * rejects as it did.
   */
  async countPublish<T>(key: string, publish: () => Promise<T> | T): Promise<T> {
    const began = Date.now();
    const answer = await publish();
    if (this.counting) {
      this.deltaOf(key).published.push(began);
      this.schedule();
    }
    return answer;
  }

  /**
   * The worker settled the record-sync message `data`, published at
   * `publishedAt` (epoch ms, as the queue says): count it off its source. A
   * value that is not a record-sync message counts nothing.
   */
  settled(data: unknown, publishedAt: number | undefined): void {
    if (!this.counting) return;
    const message = readRecordSyncMessage(data);
    if (!message) return;
    this.deltaOf(message.source).settled.push(
      typeof publishedAt === 'number' && Number.isFinite(publishedAt) ? publishedAt : undefined,
    );
    this.schedule();
  }

  /**
   * Restart the backlog of the source under `key` at zero from now: a
   * reconcile of it completed and purged. Reads no message. Never rejects.
   */
  async reset(key: string): Promise<void> {
    const store = this.store();
    if (typeof store?.resetBacklog !== 'function') return;
    try {
      await store.resetBacklog(key, new Date().toISOString());
    } catch (err) {
      this.failed(`the record-sync backlog of source '${key}' was not restarted after its reconcile`, err);
    }
  }

  /** Write every count held here now, after a write that runs. Never rejects. */
  async flush(): Promise<void> {
    if (this.timer !== undefined) {
      clearTimeout(this.timer);
      this.timer = undefined;
    }
    while (this.writing) await this.writing;
    if (this.timer !== undefined) {
      clearTimeout(this.timer);
      this.timer = undefined;
    }
    if (this.pending.size === 0) return;
    await this.write();
  }

  private schedule(): void {
    if (this.timer !== undefined || this.writing) return;
    const wait = Math.max(0, this.lastWriteAt + this.flushMs - Date.now());
    this.timer = setTimeout(() => {
      this.timer = undefined;
      void this.write();
    }, wait);
    (this.timer as { unref?: () => void }).unref?.();
  }

  private write(): Promise<void> {
    const deltas = [...this.pending];
    this.pending.clear();
    const store = this.store();
    const run = async (): Promise<void> => {
      if (typeof store?.applyBacklog !== 'function') return;
      for (const [key, delta] of deltas) {
        try {
          await store.applyBacklog(key, delta as KnowledgeSyncBacklogDelta);
        } catch (err) {
          this.failed(`the record-sync backlog of source '${key}' was not written`, err);
        }
      }
    };
    const writing = run().finally(() => {
      this.writing = undefined;
      this.lastWriteAt = Date.now();
      if (this.pending.size > 0) this.schedule();
    });
    this.writing = writing;
    return writing;
  }
}

/** Each service's counter, by the one host its facets are handed as `this` (`knowledge-service-host.ts`). */
const counters = new WeakMap<object, KnowledgeSyncBacklogCounter>();

/** The backlog counter of the service whose host is `host`: made on first use, kept for the service's life. */
export function syncBacklogOf(
  host: Pick<KnowledgeServiceHost, 'options' | 'syncStateWriteFailed'>,
): KnowledgeSyncBacklogCounter {
  let counter = counters.get(host);
  if (counter === undefined) {
    counter = new KnowledgeSyncBacklogCounter(
      () => host.options.syncState,
      (what, err) => host.syncStateWriteFailed(what, err),
    );
    counters.set(host, counter);
  }
  return counter;
}

/**
 * Write every backlog count `service` holds on this node now (otherwise
 * written within {@link SYNC_BACKLOG_FLUSH_MS}): the plugin's teardown, once
 * its worker is unsubscribed. Never rejects.
 */
export function flushSyncBacklog(service: KnowledgeService): Promise<void> {
  return syncBacklogOf(knowledgeServiceHost.of(service)).flush();
}
