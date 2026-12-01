// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import type {
  IQueueService,
  QueuePublishOptions,
  QueueMessage,
  QueueMessageRecord,
  QueueHandler,
  QueueBatchHandler,
  QueueBatchOutcome,
  QueueBatchSubscribeOptions,
} from '@objectstack/spec/contracts';
import { SysJobQueue } from '@objectstack/platform-objects/audit';
import { DispatchLoop, DEFAULT_MAX_IDLE_INTERVAL_MS, wakeAfterOpenUnitsCommit } from '@objectstack/core';
import {
  SYSTEM_CTX,
  uid,
  nowIso,
  parseJson,
  lifecycleDurationMs,
  type JobEngine,
  type JobClock,
  type JobLogger,
} from './common.js';

const QUEUE_TABLE = 'sys_job_queue';

/**
 * [#13993] An ISO-8601 date-time that denotes an ABSOLUTE instant — it
 * carries an explicit `Z` or a numeric offset, so reading it never consults
 * the process timezone. Same shape as the OCC seam's `ABSOLUTE_ISO_INSTANT`
 * (#13382, `packages/metadata-protocol/src/protocol.ts`): a string this
 * pattern rejects does not denote an instant and is not guessed at.
 */
const ABSOLUTE_ISO_INSTANT =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})$/;

/**
 * [#13993] A `created_at` as a driver hands it out of the record read door,
 * read as epoch milliseconds — or null when the value does not denote an
 * instant.
 *
 * `created_at` is a builtin audit column: it is not in `datetimeFields`, so no
 * declared-field coercion reaches it, and the dialects genuinely disagree on
 * its materialisation (the domain below is the one #13382 measured and #13973
 * re-measured, pinned in `driver-sql`'s
 * `sql-driver-13567-audit-stamp-materialisation.test.ts`):
 *
 *  - **JS `Date`** — Postgres / MySQL (`timestamptz` / `DATETIME(3)` are
 *    instants and the driver materialises them as `Date` on purpose;
 *    `SqlDriver.withPostgresCalendarDayAsText` says so in as many words).
 *  - **canonical ISO-8601 UTC text** — SQLite and its turso / sqlite-wasm
 *    siblings, and `driver-memory`. This adapter writes `toISOString()`.
 *  - **`number`, epoch milliseconds** — a pre-canonical or hand-migrated
 *    SQLite column; the legacy datetime repair is keyed on declared
 *    `Field.datetime` columns, and the engine-injected audit columns are not
 *    in that set.
 *  - **anything else** — not an instant. Returns null, and the caller treats
 *    the row as OUTSIDE the window: the dedup window is measured on the
 *    `created_at` axis, so a row that cannot be placed on that axis cannot be
 *    inside it (and duplicate delivery is tolerated by contract — see
 *    `claimBatch` — while "suppress forever" is the very defect #13993
 *    removes).
 */
function createdAtInstantMs(value: unknown): number | null {
  let ms: number;
  if (value instanceof Date) {
    ms = value.getTime();
  } else if (typeof value === 'number') {
    ms = value;
  } else if (typeof value === 'string' && ABSOLUTE_ISO_INSTANT.test(value.trim())) {
    ms = Date.parse(value.trim());
  } else {
    return null;
  }
  return Number.isFinite(ms) ? ms : null;
}

/**
 * How long a `completed` row survives before the platform Reaper deletes it.
 *
 * Read from the object's own ADR-0057 declaration
 * (`sys_job_queue.lifecycle.retention`, #5179) instead of being a second
 * number here: the declaration is what actually runs (LifecycleService sweeps
 * every registered object hourly), so a copy in this file could only ever be
 * a copy that drifts. A missing or unparseable declaration throws: the queue's
 * dedup contract below is defined against this window, so "no window" is not a
 * state the adapter can run in.
 */
export function completedRetentionWindowMs(): number {
  const maxAge = SysJobQueue.lifecycle?.retention?.maxAge;
  if (!maxAge) {
    throw new Error(
      '[service-queue] sys_job_queue no longer declares lifecycle.retention — DbQueueAdapter dedups against '
      + 'terminal rows by `created_at` window and relies on that declared retention to keep them (ADR-0057). '
      + 'Restore the declaration in @objectstack/platform-objects rather than sweeping the table from here: '
      + 'the one platform reaper sweeps completed rows by that declaration, and a sweeper here would be a '
      + 'second copy of the window, free to drift from the first.',
    );
  }
  return lifecycleDurationMs(maxAge);
}

/**
 * [#5195] The shape `LifecycleService.registerRetentionFloor()` accepts.
 *
 * Restated here rather than imported: `@objectstack/objectql` is a
 * devDependency of this package on purpose (the queue must not drag the engine
 * into every install), so its types are not available to this package's
 * consumers at build time.
 */
export interface QueueRetentionFloor {
  policy: 'retention';
  minWindowMs: number;
  declaredBy: string;
  consequence: string;
  remedy: string;
}

/**
 * [#5195] The `lifecycle` slot's contract as THIS package consumes it — the one
 * method `QueueServicePlugin` calls, and nothing else.
 *
 * Declared rather than erased to `any` at the lookup (#4127/#4251): `any` would
 * switch off checking on the single call that carries the floor, so a rename or
 * a changed argument order in `LifecycleService.registerRetentionFloor` would
 * compile here and fail at runtime inside a `try` that logs and continues —
 * i.e. the floor would silently not exist, which is precisely the silent
 * bypass #5195 exists to close.
 *
 * `registerRetentionFloor` is **optional** on purpose, and that optionality is
 * the honest part of the contract: a kernel may carry a lifecycle service that
 * predates floors, so the runtime `typeof … === 'function'` probe below is a
 * real check and the type says so, instead of an `any` that hides both the
 * check and the call.
 */
export interface LifecycleFloorRegistrar {
  registerRetentionFloor?(object: string, floor: QueueRetentionFloor): void;
}

export interface DbQueueAdapterOptions {
  /** Polling interval for the worker loop (ms, default 1000) */
  pollIntervalMs?: number;
  /**
   * [#17612] Ceiling of the IDLE backoff, in ms (default
   * {@link DEFAULT_MAX_IDLE_INTERVAL_MS}, 30 s). Each tick that claims nothing
   * doubles the delay to the next from `pollIntervalMs` up to this value; any
   * tick that claims work, and every {@link DbQueueAdapter.wake}, snaps it
   * straight back to `pollIntervalMs`.
   *
   * A value at or below `pollIntervalMs` disables the backoff and restores the
   * flat poll. What the backoff costs is latency on a row another node wrote:
   * never noticed more than this long after it became claimable. Work
   * published through THIS adapter wakes the loop, and a deferred row coming
   * due wakes it at its `scheduled_for` (#29919), so neither waits on this.
   */
  maxIdleIntervalMs?: number;
  /**
   * [#29919] No other process writes this database's `sys_job_queue` (a hosted
   * tenant kernel: one kernel per tenant database), so every row is published
   * through this adapter and wakes its loop. An idle tick then sleeps straight
   * to the next deferred row or {@link maxIdleIntervalMs} instead of
   * re-running the backoff's ramp from `pollIntervalMs` after every boot and
   * every burst — the ramp only ever bought latency on rows another process
   * wrote. Default `false`.
   */
  soleWriter?: boolean;
  /** Max messages claimed per poll tick (default 10) */
  batchSize?: number;
  /**
   * Lease duration before another worker may reclaim (ms, default 30000).
   *
   * [#30228] A claimed message is `running` under this worker until
   * `locked_until`. A LIVE handler never loses it however long it runs: the
   * worker renews the lease every third of this window while the handler is
   * inside it. A lease that runs out
   * therefore means the worker is gone — a crash, an OOM kill, a redeploy — or
   * stalled its event loop for most of a window; any worker reclaims such a
   * row on its next poll tick. The lost run
   * counts as an attempt: the row returns to `pending` on its backoff, or to
   * the dead-letter surface once `maxAttempts` is spent, so a message that
   * kills its worker every time cannot loop forever.
   *
   * Set it above the longest synchronous stretch a handler can block the
   * event loop for: renewal is a timer, and a blocked loop renews nothing.
   */
  leaseMs?: number;
  /**
   * Idempotency window — how long the same key blocks re-publish (ms, default 24h).
   *
   * Must not exceed `sys_job_queue`'s declared retention for `completed` rows
   * ({@link completedRetentionWindowMs}, 7d): the window is evaluated against
   * rows that are still in the table, so a longer window would silently start
   * accepting duplicates as soon as the Reaper swept the row it dedups
   * against. The constructor rejects that configuration (#5179).
   */
  idempotencyWindowMs?: number;
  /** Default maxAttempts when publish doesn't specify (default 3) */
  defaultMaxAttempts?: number;
  /** Unique identifier for this worker (default: random) */
  workerId?: string;
  /** Whether to auto-start the polling worker (default true) */
  autoStart?: boolean;
}

interface RegisteredHandler {
  queue: string;
  fn: QueueHandler;
}

/**
 * [#38413] The one batch handler of a queue ({@link DbQueueAdapter.subscribeBatch})
 * and the loop that drains that queue alone.
 */
interface RegisteredBatchHandler {
  queue: string;
  fn: QueueBatchHandler;
  maxBatch: number;
  loop?: DispatchLoop;
}

/**
 * DbQueueAdapter — durable, polling, DB-backed IQueueService.
 *
 * Persists every message to `sys_job_queue`. A polling worker leases
 * pending messages (CAS update status pending→running with a lease),
 * invokes registered subscribers, and retries with backoff on failure.
 * Messages that exceed `max_attempts` land in `status='dlq'`. A `running`
 * row whose lease ran out — its worker died mid-handler — is reclaimed onto
 * that same retry path (#30228, {@link DbQueueAdapterOptions.leaseMs}).
 *
 * Idempotency: publish suppresses duplicates within a configurable
 * window when `(queue, idempotencyKey)` is non-null.
 *
 * Retention: this adapter does NOT sweep the table. `completed` rows are
 * bounded by `sys_job_queue`'s declared ADR-0057 retention (7d, filtered to
 * `status='completed'`), enforced by the one platform-owned
 * `LifecycleService` reaper — see the object definition in
 * `@objectstack/platform-objects` and {@link completedRetentionWindowMs}.
 * `dlq`/`failed` rows are never swept; they are the dead-letter surface
 * ({@link DbQueueAdapter.listFailed} / {@link DbQueueAdapter.replay} /
 * {@link DbQueueAdapter.purgeFailed}).
 *
 * Designed for SQLite and Postgres alike — uses CAS via WHERE-clauses,
 * not row-level locking.
 */
export class DbQueueAdapter implements IQueueService {
  private readonly engine: JobEngine;
  private readonly logger?: JobLogger;
  private readonly clock?: JobClock;
  private readonly opts: Required<Omit<DbQueueAdapterOptions, 'workerId'>> & { workerId: string };

  private readonly handlers = new Map<string, RegisteredHandler[]>();
  /** [#38413] Batch-consumed queues ({@link subscribeBatch}), each drained by its own loop. */
  private readonly batchHandlers = new Map<string, RegisteredBatchHandler>();
  /**
   * [#38413] Ids of the rows a batch dispatch holds right now. A batch runs on
   * its queue's own loop, so it can be in flight while the main loop's tick
   * reclaims ({@link reclaimExpired}); that read must not forget their leases.
   */
  private readonly batchInFlight = new Set<string>();
  private loop?: DispatchLoop;
  /**
   * [#30228] Adapter-clock instant (ms) before which no `running` row can
   * have an expired lease, so {@link reclaimExpired}
   * need not read. `0` = read on the next tick. See that method for why the
   * bound is sound.
   */
  private reclaimNotBeforeMs = 0;
  /**
   * [#30228] Adapter-clock instant (ms) of the earliest lease still running
   * that {@link reclaimExpired}'s last read saw, or `null` when it saw none.
   * {@link nextDueAt} reports it, so an idle loop wakes when it runs out.
   */
  private earliestLiveLeaseMs: number | null = null;
  /**
   * [#30228] {@link DbQueueAdapterOptions.soleWriter} only: the lease
   * (adapter-clock ms) of each row this process claimed and has not yet
   * settled — completed, retried, dead-lettered or released. A sole writer's
   * only other source of `running` rows is its previous process, which the
   * first read after `start` covers; so instead of re-reading every lease
   * window, it reads again only when one of these runs out — a settling write
   * that failed and left its row `running`.
   */
  private readonly unsettledLeases = new Map<string, number>();

  constructor(args: {
    engine: JobEngine;
    logger?: JobLogger;
    clock?: JobClock;
    options?: DbQueueAdapterOptions;
  }) {
    this.engine = args.engine;
    this.logger = args.logger;
    this.clock = args.clock;
    const o = args.options ?? {};
    this.opts = {
      pollIntervalMs: o.pollIntervalMs ?? 1000,
      maxIdleIntervalMs: o.maxIdleIntervalMs ?? DEFAULT_MAX_IDLE_INTERVAL_MS,
      soleWriter: o.soleWriter ?? false,
      batchSize: o.batchSize ?? 10,
      leaseMs: o.leaseMs ?? 30_000,
      idempotencyWindowMs: o.idempotencyWindowMs ?? 24 * 60 * 60 * 1000,
      defaultMaxAttempts: o.defaultMaxAttempts ?? 3,
      autoStart: o.autoStart ?? true,
      workerId: o.workerId ?? uid('worker'),
    };

    // [#5179] The dedup window only means anything while the row it dedups
    // against still exists. `completed` rows now expire on the declared
    // retention window, so an idempotency window LONGER than it would quietly
    // degrade into "dedup for as long as the Reaper happens not to have run" —
    // duplicate deliveries appearing days later, with nothing in any log. The
    // two windows are ordered here, at construction, rather than tolerated at
    // publish time: the fix is a config or declaration change, and both are
    // named in the message.
    const retentionMs = completedRetentionWindowMs();
    if (this.opts.idempotencyWindowMs > retentionMs) {
      throw new Error(
        `[service-queue] idempotencyWindowMs (${this.opts.idempotencyWindowMs}ms) exceeds the retention window `
        + `sys_job_queue declares for completed rows (${retentionMs}ms, lifecycle.retention.maxAge — ADR-0057). `
        + 'Terminal-row dedup is evaluated by `created_at` against that same window, so the longer setting would '
        + 'silently accept duplicates once a row is reaped. Lower idempotencyWindowMs, or raise the declared '
        + 'retention (both windows are measured from `created_at`).',
      );
    }
  }

  /** The configured dedup window (ms) — the number the floor below is made of. */
  get idempotencyWindowMs(): number {
    return this.opts.idempotencyWindowMs;
  }

  /**
   * [#5195] The retention floor `sys_job_queue` must satisfy for this adapter's
   * dedup contract to mean anything, handed to `LifecycleService`
   * (`registerRetentionFloor`) by `QueueServicePlugin`.
   *
   * The constructor check above only reads the object's **declaration**. ADR-0057
   * P4 lets an operator override that window per environment/tenant through the
   * `lifecycle` settings namespace, which the constructor cannot see: set
   * `lifecycle.retention_overrides.sys_job_queue.maxAge = '1h'` and completed
   * rows vanish an hour after they are written while publish keeps dedupping
   * against a 24h window — duplicate deliveries resume, with nothing in any log.
   * Registering the floor is what closes that door, and it carries the number
   * this adapter was actually CONSTRUCTED with rather than a static copy of the
   * default (a per-kernel option cannot live in the object's declaration).
   */
  retentionFloor(): QueueRetentionFloor {
    const ms = this.opts.idempotencyWindowMs;
    // Settings are authored as ADR-0057 duration literals, not milliseconds, so
    // the remedy quotes one the operator can paste — rounded UP, since a
    // rounded-down literal would be rejected by the very floor it is meant to
    // satisfy.
    const literal = `${Math.ceil(ms / 3_600_000)}h`;
    return {
      policy: 'retention',
      minWindowMs: ms,
      declaredBy: 'com.objectstack.service.queue',
      consequence:
        `DbQueueAdapter dedups sys_job_queue publishes by comparing created_at against its ${ms}ms `
        + 'idempotency window, so a shorter retention deletes the very rows that check reads — '
        + 'duplicate deliveries resume silently, with nothing in any log.',
      remedy:
        `set lifecycle.retention_overrides.sys_job_queue.maxAge to '${literal}' or longer, or lower `
        + "QueueServicePlugin's db.idempotencyWindowMs to the window you actually want (both are measured "
        + 'from created_at).',
    };
  }

  // ── IQueueService ────────────────────────────────────────────────

  async publish<T = unknown>(
    queue: string,
    data: T,
    options?: QueuePublishOptions,
  ): Promise<string> {
    const opts = options ?? {};
    const now = this.now();

    // Idempotency check.
    //
    // [#5179] This is the reason `sys_job_queue`'s retention is filtered and
    // generous rather than aggressive: a terminal (`completed`/`dlq`) row
    // blocks a re-publish only while its `created_at` is inside the
    // idempotency window, so the row must SURVIVE that long. The declared
    // retention (7d on `completed`, nothing on `dlq`) is measured on the very
    // same `created_at` axis and is ≥ this window — enforced in the
    // constructor — which makes "the reaper deleted a row the dedup check
    // needed" unrepresentable rather than merely unlikely.
    if (opts.idempotencyKey) {
      const windowStartMs = now.getTime() - this.opts.idempotencyWindowMs;
      const existing = await this.engine.find(QUEUE_TABLE, {
        where: {
          queue,
          idempotency_key: opts.idempotencyKey,
          // Only block if not yet terminal — completed/dlq dedup is by window via created_at
        },
        limit: 5,
        context: SYSTEM_CTX,
      });
      const blocking = (existing ?? []).find((row: any) => {
        if (row.status === 'pending' || row.status === 'running') return true;
        // [#13993] Compare INSTANTS, not strings (#13382's shape). The old
        // `String(row.created_at) >= windowStart` was a lexicographic compare
        // whose left side, on Postgres/MySQL, is a `Date.toString()` starting
        // with a weekday LETTER — unconditionally above the ISO text's digit —
        // so every terminal row blocked forever and publish() silently
        // enqueued nothing. An instant compare gives every materialisation the
        // same verdict; a row whose created_at denotes no instant cannot be
        // inside the window (see createdAtInstantMs).
        const createdAtMs = createdAtInstantMs(row.created_at);
        return createdAtMs !== null && createdAtMs >= windowStartMs;
      });
      if (blocking) return String(blocking.id);
    }

    const id = uid('msg');
    const scheduledFor = opts.scheduledFor
      ? new Date(opts.scheduledFor).toISOString()
      : opts.delay
        ? new Date(now.getTime() + opts.delay).toISOString()
        : now.toISOString();

    const maxAttempts = opts.maxAttempts
      ?? (opts.retries != null ? opts.retries + 1 : this.opts.defaultMaxAttempts);
    const backoff = opts.backoff ?? { type: 'exponential' as const, delayMs: 1000 };

    await this.engine.insert(QUEUE_TABLE, {
      id,
      queue,
      idempotency_key: opts.idempotencyKey ?? null,
      payload_json: JSON.stringify(data ?? null),
      metadata_json: opts.metadata ? JSON.stringify(opts.metadata) : null,
      status: 'pending',
      priority: opts.priority ?? 100,
      attempts: 0,
      max_attempts: maxAttempts,
      backoff_type: backoff.type,
      backoff_delay_ms: backoff.delayMs,
      backoff_max_delay_ms: backoff.maxDelayMs ?? null,
      scheduled_for: scheduledFor,
      created_at: now.toISOString(),
      updated_at: now.toISOString(),
    }, { context: SYSTEM_CTX });

    // [#17612] Tick now rather than wait out the idle backoff — but only for a
    // row that is claimable THIS instant: waking for a deferred row would reset
    // the backoff to `pollIntervalMs` for a tick guaranteed to claim nothing.
    // [#29919] A deferred row instead tells the loop when it comes due — no
    // read, no tick now — so it goes out on time even with a minutes-long
    // ceiling, rather than up to a backed-off interval late.
    const untilDueMs = Date.parse(scheduledFor) - now.getTime();
    // [#37705] A row written in a unit is visible to the tick once that unit commits.
    // [#38413] The loop that delivers THIS queue: a batch-consumed queue has
    // its own, so a publish to it neither ticks nor paces any other queue.
    const loop = (): DispatchLoop | undefined => this.batchHandlers.get(queue)?.loop ?? this.loop;
    if (untilDueMs <= 0) wakeAfterOpenUnitsCommit(this.engine, () => loop()?.wake());
    else loop()?.wakeAt(Date.now() + untilDueMs);

    return id;
  }

  async subscribe<T = unknown>(queue: string, handler: QueueHandler<T>): Promise<void> {
    if (this.batchHandlers.has(queue)) {
      throw new Error(
        `[service-queue] queue '${queue}' already has a batch handler (subscribeBatch); a queue takes either `
        + 'per-message handlers or one batch handler. Unsubscribe the batch handler first.',
      );
    }
    const existing = this.handlers.get(queue) ?? [];
    existing.push({ queue, fn: handler as QueueHandler });
    this.handlers.set(queue, existing);
    if (this.opts.autoStart) this.start();
  }

  /**
   * [#38413] `IQueueService.subscribeBatch`: the queue is drained by a loop of
   * its own, which claims up to `maxBatch` due rows per tick, hands them to
   * `handler` in one call while renewing every claimed row's lease, settles
   * each row by its own outcome (completed, another attempt on its backoff,
   * or `dlq` once its attempts are spent — the per-message path's settling),
   * and ticks again at once while a claim comes back full. Every other queue
   * keeps the main loop: its handlers are still called one message at a time,
   * at most `batchSize` per `pollIntervalMs`, exactly as before.
   */
  async subscribeBatch<T = unknown>(
    queue: string,
    handler: QueueBatchHandler<T>,
    options: QueueBatchSubscribeOptions,
  ): Promise<void> {
    const maxBatch = options?.maxBatch;
    if (typeof maxBatch !== 'number' || !Number.isInteger(maxBatch) || maxBatch < 1) {
      throw new Error(`[service-queue] subscribeBatch on queue '${queue}': maxBatch must be a positive integer, got ${String(maxBatch)}.`);
    }
    if (this.handlers.has(queue)) {
      throw new Error(
        `[service-queue] queue '${queue}' already has per-message handlers (subscribe); a queue takes either `
        + 'per-message handlers or one batch handler. Unsubscribe them first.',
      );
    }
    if (this.batchHandlers.has(queue)) {
      throw new Error(`[service-queue] queue '${queue}' already has a batch handler; a queue takes one. Unsubscribe it first.`);
    }
    this.batchHandlers.set(queue, { queue, fn: handler as QueueBatchHandler, maxBatch });
    if (this.opts.autoStart) this.start();
  }

  async unsubscribe(queue: string): Promise<void> {
    this.handlers.delete(queue);
    const batch = this.batchHandlers.get(queue);
    if (batch) {
      this.batchHandlers.delete(queue);
      const loop = batch.loop;
      batch.loop = undefined;
      await loop?.stop();
    }
  }

  /**
   * The pending messages of `queue`. [#38413] Counted by the engine's `count`
   * when it has one (the ObjectQL engine does), so a backlog larger than any
   * page is answered exactly; an engine without it is read up to 10,000 rows,
   * and the answer then stops at 10,000.
   */
  async getQueueSize(queue: string): Promise<number> {
    // `count` is not on `JobEngine` (a narrow seam every engine double fills);
    // the engine the plugin hands in carries it (`IDataEngine.count`).
    const counter = (this.engine as JobEngine & { count?: (object: string, query?: unknown, options?: unknown) => Promise<number> });
    if (typeof counter.count === 'function') {
      return counter.count(QUEUE_TABLE, { where: { queue, status: 'pending' } }, { context: SYSTEM_CTX });
    }
    const rows = await this.engine.find(QUEUE_TABLE, {
      where: { queue, status: 'pending' },
      limit: 10_000,
      context: SYSTEM_CTX,
    });
    return rows?.length ?? 0;
  }

  async purge(queue: string): Promise<void> {
    const rows = await this.engine.find(QUEUE_TABLE, {
      where: { queue, status: 'pending' },
      limit: 10_000,
      context: SYSTEM_CTX,
    });
    for (const row of rows ?? []) {
      // `where: { id }` — the engine's delete has no top-level `id` option.
      // The old `{ id: row.id }` bag carried no predicate at all, so every
      // purge delete threw "Delete requires an ID or options.multi=true"
      // straight into this catch: purge logged a warn per row and deleted
      // NOTHING (#4371 option-2 survey).
      try { await this.engine.delete(QUEUE_TABLE, { where: { id: row.id }, context: SYSTEM_CTX }); }
      catch (err) { this.logger?.warn?.('DbQueueAdapter: purge delete failed', err as any); }
    }
  }

  async listFailed(
    queue?: string,
    options?: { limit?: number; offset?: number },
  ): Promise<QueueMessageRecord[]> {
    const where: any = { status: 'dlq' };
    if (queue) where.queue = queue;
    const rows = await this.engine.find(QUEUE_TABLE, {
      where,
      limit: options?.limit ?? 100,
      offset: options?.offset,
      orderBy: [{ field: 'created_at', order: 'desc' }],
      context: SYSTEM_CTX,
    });
    return (rows ?? []).map((r: any) => this.rowToRecord(r));
  }

  async replay(messageId: string): Promise<void> {
    const row = await this.loadById(messageId);
    if (!row) throw new Error(`MESSAGE_NOT_FOUND: ${messageId}`);
    if (row.status !== 'dlq' && row.status !== 'failed') {
      throw new Error(`INVALID_STATE: cannot replay message in status=${row.status}`);
    }
    const now = this.now();
    await this.engine.update(QUEUE_TABLE, {
      id: messageId,
      status: 'pending',
      attempts: 0,
      last_error: null,
      locked_by: null,
      locked_until: null,
      scheduled_for: now.toISOString(),
      updated_at: now.toISOString(),
    }, { context: SYSTEM_CTX });
    // [#17612] `replay` re-arms the row for RIGHT NOW, so it wakes the loop
    // unconditionally — there is no deferred case here to discriminate.
    wakeAfterOpenUnitsCommit(this.engine, () => this.wake());
  }

  async purgeFailed(messageId: string): Promise<void> {
    const row = await this.loadById(messageId);
    if (!row) return;
    if (row.status !== 'dlq' && row.status !== 'failed') {
      throw new Error(`INVALID_STATE: cannot purge message in status=${row.status}`);
    }
    await this.engine.delete(QUEUE_TABLE, { where: { id: messageId }, context: SYSTEM_CTX });
  }

  // ── Worker lifecycle ─────────────────────────────────────────────

  start(): void {
    // [#38413] Each batch-consumed queue drains on its own loop.
    for (const batch of this.batchHandlers.values()) this.startBatchLoop(batch);
    if (this.loop) return;
    // [#17612] The shared polling loop (`@objectstack/core`), not a bare
    // `setInterval`: it coalesces overlapping ticks — the job the `running`
    // flag here used to do — AND backs off while the queue is idle. A flat 1 s
    // poll cost 3600 candidate SELECTs an hour per registered queue whatever
    // was in the table; on a remote driver every one of those is an HTTP round
    // trip. The same shape #17610 removed from `NotificationDispatcher` and
    // #17623 from `HttpDispatcher`; this was the third copy.
    this.loop = new DispatchLoop({
      intervalMs: this.opts.pollIntervalMs,
      maxIdleIntervalMs: this.opts.maxIdleIntervalMs,
      soleWriter: this.opts.soleWriter,
      nextDueAt: () => this.nextDueAt(),
      runTick: () => this.pollOnce(),
      onTickError: (err) => { this.logger?.warn?.('DbQueueAdapter: poll tick failed', err); },
    });
    this.loop.start();
  }

  async stop(): Promise<void> {
    const loops: DispatchLoop[] = [];
    for (const batch of this.batchHandlers.values()) {
      if (batch.loop) loops.push(batch.loop);
      batch.loop = undefined;
    }
    if (this.loop) loops.push(this.loop);
    this.loop = undefined;
    await Promise.all(loops.map((loop) => loop.stop()));
  }

  /**
   * [#38413] The loop of one batch-consumed queue: the main loop's backoff
   * and due-time reads, over that queue alone. A tick that claimed a full
   * batch asks for the next at once (a backlog drains at the handler's
   * speed); a short or empty one waits as the main loop waits. Reclaiming
   * expired leases stays with the main loop, which runs while any queue is
   * subscribed.
   */
  private startBatchLoop(batch: RegisteredBatchHandler): void {
    if (batch.loop) return;
    const loop = new DispatchLoop({
      intervalMs: this.opts.pollIntervalMs,
      maxIdleIntervalMs: this.opts.maxIdleIntervalMs,
      soleWriter: this.opts.soleWriter,
      nextDueAt: () => this.dueAt([batch.queue], false),
      runTick: async () => {
        const claimed = await this.pollBatchOnce(batch.queue);
        if (claimed >= batch.maxBatch) loop.wake();
        return claimed;
      },
      onTickError: (err) => { this.logger?.warn?.(`DbQueueAdapter: batch poll of ${batch.queue} failed`, err); },
    });
    batch.loop = loop;
    loop.start();
  }

  /**
   * [#17612] Work is claimable now: run a tick at once and reset the idle
   * backoff. A no-op while the worker is stopped — `start()` ticks immediately
   * anyway. This is what keeps {@link DbQueueAdapterOptions.maxIdleIntervalMs}
   * off the latency path for anything published through this process.
   */
  wake(): void {
    this.loop?.wake();
    for (const batch of this.batchHandlers.values()) batch.loop?.wake();
  }

  /**
   * Test-friendly synchronous poll. Answers how many rows the tick moved:
   * messages dispatched, plus expired leases reclaimed (#30228) — a reclaimed
   * row is work the next tick claims, so the loop must not back off over it.
   */
  async pollOnce(): Promise<number> {
    const queues = [...this.handlers.keys()];
    // [#38413] A batch-consumed queue is claimed by its own loop
    // ({@link pollBatchOnce}), never here; this tick still reclaims for it.
    if (queues.length === 0 && this.batchHandlers.size === 0) return 0;

    let processed = await this.reclaimExpired();
    for (const queue of queues) {
      const claimed = await this.claimBatch(queue, this.opts.batchSize);
      for (const row of claimed) {
        await this.dispatch(row);
        processed++;
      }
    }
    return processed;
  }

  /**
   * [#38413] Test-friendly synchronous poll of one batch-consumed queue:
   * claim up to its `maxBatch` due rows, hand them to its handler in one
   * call, settle each by its own outcome. Answers how many rows it claimed.
   */
  async pollBatchOnce(queue: string): Promise<number> {
    const batch = this.batchHandlers.get(queue);
    if (!batch) return 0;
    // Each row is in flight from its claim on, so a main-loop reclaim whose
    // read was in flight during this claim keeps its lease entry.
    const claimed = await this.claimSet(queue, batch.maxBatch, this.batchInFlight);
    if (claimed.length === 0) return 0;
    await this.dispatchBatch(batch, claimed);
    return claimed.length;
  }

  /**
   * [#29919] When the earliest deferred `pending` row of a subscribed queue
   * comes due, on the loop's clock (`Date.now()`), or `null` when none is
   * deferred. One read for every subscribed queue, asked by the loop once per
   * idle streak; it sorts the deferred rows, of which an idle queue has none.
   *
   * `scheduled_for` is the only due time a queue row carries: every write that
   * returns a row to `pending` clears its lease (`locked_until`), so no lease
   * expiry gates a `pending` row.
   *
   * [#30228] A `running` row comes due too, when its lease runs out and
   * {@link reclaimExpired} may take it back. The earliest live lease that
   * method's last read saw is folded in at no read of its own — that read ran
   * on the empty tick this answer follows, or the bound it set has not passed
   * yet — and so are a sole writer's own unsettled claims. So a sole-writer
   * loop, which otherwise sleeps to the ceiling, wakes for a row its own
   * previous process left `running` across a restart, or one a failed
   * settling write of this process left behind.
   */
  private async nextDueAt(): Promise<number | null> {
    const queues = [...this.handlers.keys()];
    if (queues.length === 0 && this.batchHandlers.size === 0) return null;
    return this.dueAt(queues, true);
  }

  /**
   * The due-time read of {@link nextDueAt} over `queues`; `leases` folds in
   * the lease expiries only the main loop acts on ([#38413]: a batch loop
   * passes `false`, reclaiming stays with the main loop).
   */
  private async dueAt(queues: string[], leases: boolean): Promise<number | null> {
    const now = this.now();
    const rows = queues.length === 0 ? [] : await this.engine.find(QUEUE_TABLE, {
      where: {
        queue: { $in: queues },
        status: 'pending',
        scheduled_for: { $gt: now.toISOString() },
      },
      fields: ['scheduled_for'],
      orderBy: [{ field: 'scheduled_for', order: 'asc' }],
      limit: 1,
      context: SYSTEM_CTX,
    });
    const cell = rows?.[0]?.scheduled_for;
    // Instants, not strings — the dialects materialize `scheduled_for`
    // differently (ISO text on SQLite/turso, a `Date` on Postgres/MySQL).
    const scheduledMs = cell ? new Date(cell).getTime() : NaN;
    const leaseMs = leases
      ? Math.min(this.earliestLiveLeaseMs ?? Infinity, this.earliestUnsettledLeaseMs() ?? Infinity)
      : Infinity;
    const dueMs = Math.min(
      Number.isFinite(scheduledMs) ? scheduledMs : Infinity,
      leaseMs,
    );
    if (!Number.isFinite(dueMs)) return null;
    // Re-based onto the loop's clock, so an injected `clock` keeps its meaning.
    return Date.now() + (dueMs - now.getTime());
  }

  // ── Internals ────────────────────────────────────────────────────

  /**
   * [#30228] Return every `running` row whose lease ran out to the retry path,
   * and answer how many were reclaimed.
   *
   * Every queue's, not only the subscribed ones': reclaiming runs nothing (the
   * row goes back to `pending` for whichever worker subscribes to it), and the
   * predicate is then the claim read's own plain equality on `status`, served
   * by the declared `status` index — no operator a stand-in engine might not
   * answer.
   *
   * ## Why a lease that ran out means a dead worker, not a slow one
   *
   * {@link dispatch} renews its lease every third of `leaseMs` for as long as
   * the handler runs ({@link renewLease}). So `locked_until` passes only when
   * the holder stopped renewing — the process died, or its event loop was
   * blocked for most of a window. Without the renewal, any handler slower than
   * `leaseMs` would be reclaimed while still running and run twice.
   *
   * ## Why the lost run counts as an attempt
   *
   * The handler's attempt is written only after it settles, so a worker that
   * died left the row's `attempts` one short. Reclaiming without counting would
   * retry forever a message that kills its worker every time (an OOM on a
   * large payload). So the reclaim writes that attempt down and takes the same
   * branch a thrown handler takes: `pending` on its backoff, or `dlq` once
   * `max_attempts` is spent.
   *
   * ## Why the write is a compare-and-set
   *
   * The write re-states the expiry in its predicate (`status`, `locked_by` and
   * an expired `locked_until`), so a lease renewed between this read and this
   * write — a holder that was alive after all — matches nothing and keeps its
   * run. It is a `multi: true` write on purpose: the by-id path binds only
   * the primary key and would drop the rest of the predicate. Two workers
   * reclaiming the same row write the same values from the same read; neither
   * runs it, so that race costs nothing.
   *
   * ## Why it does not read on every tick
   *
   * One read answers every queue, and it also returns the
   * earliest lease still running. Until the earlier of that lease and
   * `now + leaseMs` no lease can run out: every row already `running` was
   * in the read, and a row claimed after it carries a lease of at least
   * `leaseMs` from its claim — every node of one deployment runs the same
   * `QueueServicePlugin` options — and renewal only ever moves a lease later. So
   * a busy 1 s poll pays one read per lease window, an idle one at most one
   * per tick, and an expired lease is still reclaimed on the first tick after
   * it runs out.
   *
   * A {@link DbQueueAdapterOptions.soleWriter} drops the `now + leaseMs`
   * term: no other process claims rows, so after the first read (which finds
   * what a crashed previous process left behind) the only leases that can run
   * out are the ones that read saw and this process's own unsettled claims
   * ({@link unsettledLeases}). An idle sole writer then reads once per boot.
   */
  private async reclaimExpired(): Promise<number> {
    const now = this.now();
    const nowMs = now.getTime();
    if (nowMs < this.reclaimNotBeforeMs && !this.anyUnsettledLeaseExpired(nowMs)) return 0;
    const max = this.opts.batchSize;
    const rows = await this.engine.find(QUEUE_TABLE, {
      where: { status: 'running' },
      fields: [
        'id', 'queue', 'locked_by', 'locked_until', 'attempts', 'max_attempts',
        'backoff_type', 'backoff_delay_ms', 'backoff_max_delay_ms',
      ],
      orderBy: [{ field: 'locked_until', order: 'asc' }],
      limit: max,
      context: SYSTEM_CTX,
    });

    let earliestLive: number | null = null;
    let reclaimed = 0;
    for (const row of rows ?? []) {
      // Instants, not strings: `locked_until` is a declared `Field.datetime`
      // and the dialects materialize it differently (see claimBatch). A
      // `running` row with no lease at all was never validly claimed, so it is
      // as orphaned as an expired one.
      const leaseMs = row.locked_until ? new Date(row.locked_until).getTime() : NaN;
      if (Number.isFinite(leaseMs) && leaseMs > nowMs) {
        earliestLive = earliestLive === null ? leaseMs : Math.min(earliestLive, leaseMs);
        continue;
      }
      if (await this.reclaimRow(row, now)) {
        reclaimed++;
        // [#38413] A reclaimed row of a batch-consumed queue is due again on
        // that queue's own loop: wake it rather than leave the row to its
        // idle backoff.
        this.batchHandlers.get(row.queue)?.loop?.wake();
      }
    }
    this.earliestLiveLeaseMs = earliestLive;
    // The read is the truth about every `running` row, this process's own
    // included: no per-message dispatch is in flight while a tick reclaims.
    // [#38413] A batch dispatch may be (it runs on its queue's own loop): its
    // rows keep their entries, renewed by that dispatch.
    for (const id of [...this.unsettledLeases.keys()]) {
      if (!this.batchInFlight.has(id)) this.unsettledLeases.delete(id);
    }
    const windowMs = this.opts.soleWriter ? Infinity : nowMs + this.opts.leaseMs;
    // A full page may hide more expired rows behind it: read again next tick.
    this.reclaimNotBeforeMs = (rows?.length ?? 0) >= max
      ? 0
      : Math.min(windowMs, earliestLive ?? Infinity);
    return reclaimed;
  }

  /** [#30228] Whether one of this sole writer's unsettled claims ran out of lease. */
  private anyUnsettledLeaseExpired(nowMs: number): boolean {
    for (const until of this.unsettledLeases.values()) if (until <= nowMs) return true;
    return false;
  }

  /** [#30228] Earliest lease among this sole writer's unsettled claims, or null. */
  private earliestUnsettledLeaseMs(): number | null {
    let min: number | null = null;
    for (const until of this.unsettledLeases.values()) min = min === null ? until : Math.min(min, until);
    return min;
  }

  /** [#30228] A claimed row reached a settling write: its lease is no longer this process's concern. */
  private settled(id: unknown): void {
    this.unsettledLeases.delete(String(id));
  }

  /** [#30228] The compare-and-set write of {@link reclaimExpired}, one row. */
  private async reclaimRow(row: any, now: Date): Promise<boolean> {
    const nowIso = now.toISOString();
    const attempts = (row.attempts ?? 0) + 1;
    const maxAttempts = row.max_attempts ?? this.opts.defaultMaxAttempts;
    const lastError = `lease expired: worker ${row.locked_by ?? '(none)'} did not finish within its lease `
      + '(process crash, OOM kill or redeploy); reclaimed as a failed attempt';
    const patch = attempts >= maxAttempts
      ? { status: 'dlq', completed_at: nowIso }
      : { status: 'pending', scheduled_for: new Date(now.getTime() + this.computeBackoff(row, attempts)).toISOString() };
    try {
      const res = await this.engine.update(QUEUE_TABLE, {
        ...patch,
        attempts,
        last_error: lastError,
        locked_by: null,
        locked_until: null,
        updated_at: nowIso,
      }, {
        where: {
          id: row.id,
          status: 'running',
          locked_by: row.locked_by ?? null,
          $or: [{ locked_until: null }, { locked_until: { $lte: nowIso } }],
        },
        multi: true,
        context: SYSTEM_CTX,
      });
      const landed = typeof res === 'number' ? res > 0 : true;
      if (landed) {
        this.logger?.warn?.('DbQueueAdapter: reclaimed a message whose lease expired', {
          id: row.id, lockedBy: row.locked_by, attempts, maxAttempts, status: patch.status,
        } as any);
      }
      return landed;
    } catch (err) {
      this.logger?.warn?.('DbQueueAdapter: reclaim CAS failed', err as any);
      return false;
    }
  }

  /**
   * [#30228] Keep this worker's lease on a row while its handler runs: every
   * third of `leaseMs`, move `locked_until` a full window ahead. The write is
   * a compare-and-set on `locked_by` — `multi: true` for the reason
   * {@link reclaimExpired} gives — so a lease that was reclaimed underneath
   * (this worker stalled past it) is not silently taken back. Returns the
   * stop function {@link dispatch} calls once the handler settles.
   *
   * [#38413] A batch dispatch renews all its rows in one write
   * (`id: { $in: ids }`); fewer rows matched than it holds means a lease was
   * lost underneath.
   */
  private renewLease(idOrIds: string | string[]): () => void {
    const ids = typeof idOrIds === 'string' ? [idOrIds] : idOrIds;
    const id = typeof idOrIds === 'string' ? idOrIds : { $in: ids };
    let inFlight = false;
    const timer = setInterval(() => {
      if (inFlight) return;
      inFlight = true;
      const now = this.now();
      void Promise.resolve()
        .then(() => this.engine.update(QUEUE_TABLE, {
          locked_until: new Date(now.getTime() + this.opts.leaseMs).toISOString(),
          updated_at: now.toISOString(),
        }, {
          where: { id, status: 'running', locked_by: this.opts.workerId },
          multi: true,
          context: SYSTEM_CTX,
        }))
        .then((res) => {
          if (typeof res === 'number' && res < ids.length) {
            this.logger?.warn?.('DbQueueAdapter: lease lost while the handler was still running', { id } as any);
          } else {
            for (const held of ids) {
              if (this.unsettledLeases.has(held)) this.unsettledLeases.set(held, now.getTime() + this.opts.leaseMs);
            }
          }
        })
        .catch((err) => { this.logger?.warn?.('DbQueueAdapter: lease renewal failed', err as any); })
        .finally(() => { inFlight = false; });
    }, Math.max(1, Math.floor(this.opts.leaseMs / 3)));
    (timer as { unref?: () => void }).unref?.();
    return () => clearInterval(timer);
  }

  /**
   * The claim read: up to `limit` due `pending` rows of `queue`, in claim
   * order. Shared by {@link claimBatch} and {@link claimSet}.
   */
  private async readClaimCandidates(queue: string, limit: number, now: Date): Promise<any[]> {
    return this.engine.find(QUEUE_TABLE, {
      where: {
        queue,
        status: 'pending',
        // [#17612] DUE-ness is a SQL predicate, not a post-`LIMIT` filter.
        //
        // This used to read every pending row in `priority` order, take the
        // first `max * 3`, and only then drop the ones whose `scheduled_for`
        // is still in the future — so a batch of high-priority jobs scheduled
        // for later filled the whole candidate window and the already-due
        // low-priority work behind them was never reachable. Measured on this
        // package's own fake engine at `batchSize = 10` (candidate cap 30):
        // 30 future-dated priority-1 rows + 1 due priority-100 row claimed
        // **0** per poll, indefinitely; with 29 future-dated rows it claimed 1.
        // Head-of-line starvation, not a slow query.
        //
        // `LIMIT` now applies to the DUE set. `null` is "no delay, run now" —
        // the same reading the JS guard below has always taken — so it needs
        // its own leg: SQL `NULL <= ?` is NULL, never true. Same shape as
        // `SqlOutboxStore.claim`'s `next_attempt_at` predicate.
        $or: [{ scheduled_for: null }, { scheduled_for: { $lte: now.toISOString() } }],
      },
      limit,
      orderBy: [
        { field: 'priority', order: 'asc' },
        { field: 'scheduled_for', order: 'asc' },
      ],
      context: SYSTEM_CTX,
    });
  }

  /**
   * Whether a candidate row of {@link readClaimCandidates} may be claimed at
   * `nowMs`.
   *
   * [#17612] Kept as the AUTHORITY on due-ness, not as a fallback for an
   * engine that ignored the read's predicate. `scheduled_for` is a declared
   * `Field.datetime`, and the dialects materialize it differently (canonical
   * ISO text on SQLite/turso, a JS `Date` on Postgres/MySQL — the domain
   * #13993 measured for `created_at` above); comparing INSTANTS here is what
   * makes the verdict independent of that. The predicate decides WHICH rows
   * `LIMIT` sees; this decides whether a row is due.
   */
  private isClaimable(row: any, nowMs: number): boolean {
    const sched = row.scheduled_for ? new Date(row.scheduled_for).getTime() : 0;
    if (sched > nowMs) return false;
    // Honor existing lease
    const lockedUntil = row.locked_until ? new Date(row.locked_until).getTime() : 0;
    return !(row.locked_by && lockedUntil > nowMs);
  }

  /**
   * Claim up to `max` due rows of `queue` for the main loop's per-message
   * dispatch.
   *
   * [#38578] The claim is the same compare-and-set as the batch path's
   * ({@link claimCandidates}): ONE write over the candidate ids, matched on
   * `status: 'pending'` and due as well as id. A claim matched by id alone
   * let two nodes that both read a row as pending both claim it — the second
   * write overwrote the first node's lease — and both dispatch it, so a
   * per-message consumer (a mail send) ran twice. Pacing is unchanged: at
   * most `max` rows per tick, each handed to its handler alone by
   * {@link pollOnce}.
   */
  private async claimBatch(queue: string, max: number): Promise<any[]> {
    const now = this.now();
    const nowMs = now.getTime();
    // The read over-fetches so rows {@link isClaimable} turns away do not
    // shorten the tick; the write takes at most `max` of the rest.
    const candidates = (await this.readClaimCandidates(queue, max * 3, now) ?? [])
      .filter((row: any) => this.isClaimable(row, nowMs))
      .slice(0, max);
    return this.claimCandidates(candidates, now, null, 'DbQueueAdapter: claim CAS failed');
  }

  /**
   * [#38548] The batch path's claim ({@link pollBatchOnce}): up to `max` due
   * rows of `queue`, taken with ONE compare-and-set write over their id set
   * ({@link claimCandidates}).
   *
   * `inFlight` receives every candidate id BEFORE the write, and keeps the
   * won ones: a sole writer's lease entry is recorded only after the write, so
   * a main-loop {@link reclaimExpired} whose read was in flight during the
   * claim never drops the entry of a row this batch holds;
   * {@link dispatchBatch} takes the ids out once the batch is settled.
   */
  private async claimSet(queue: string, max: number, inFlight: Set<string>): Promise<any[]> {
    const now = this.now();
    const nowMs = now.getTime();
    const candidates = (await this.readClaimCandidates(queue, max, now) ?? [])
      .filter((row: any) => this.isClaimable(row, nowMs))
      .slice(0, max);
    return this.claimCandidates(candidates, now, inFlight, 'DbQueueAdapter: batch claim CAS failed');
  }

  /**
   * [#38548][#38578] The claim write shared by {@link claimBatch} (main loop)
   * and {@link claimSet} (batch path): take `candidates` with ONE
   * compare-and-set write over their id set, and answer the rows won, in
   * candidate order, marked `running`.
   *
   * The write is matched on the unclaimed state as well as the ids —
   * `status: 'pending'` and due — so a row another adapter claimed between
   * the candidate read and this write matches nothing, and two nodes draining
   * one store never both run it. (A claim matched by id alone overwrites the
   * other node's lease and both dispatch the row.) It is a `multi: true`
   * write for the reason {@link reclaimExpired} gives. When the store answers
   * fewer matched rows than were asked for, one read of the ids this worker
   * now holds says which rows it won.
   *
   * A sole writer's lease entry ({@link unsettledLeases}) is recorded for won
   * rows only, after the write; when the write fails it is recorded for every
   * candidate, since a write that landed before the failure leaves rows
   * `running` under this worker's lease and the sole writer reads again once
   * that lease ends. `inFlight` (the batch path's) receives every candidate
   * id before the write and keeps the won ones; the main loop passes none,
   * as no reclaim runs while its own tick claims.
   */
  private async claimCandidates(
    candidates: any[],
    now: Date,
    inFlight: Set<string> | null,
    failureMessage: string,
  ): Promise<any[]> {
    if (candidates.length === 0) return [];
    const nowMs = now.getTime();
    const nowIsoText = now.toISOString();
    const ids = candidates.map((row: any) => String(row.id));
    if (inFlight) for (const id of ids) inFlight.add(id);
    const leaseUntilMs = nowMs + this.opts.leaseMs;

    let won: Set<string>;
    try {
      const res = await this.engine.update(QUEUE_TABLE, {
        status: 'running',
        locked_by: this.opts.workerId,
        locked_until: new Date(leaseUntilMs).toISOString(),
        updated_at: nowIsoText,
      }, {
        where: {
          id: { $in: ids },
          status: 'pending',
          $or: [{ scheduled_for: null }, { scheduled_for: { $lte: nowIsoText } }],
        },
        multi: true,
        context: SYSTEM_CTX,
      });
      if (typeof res === 'number' && res >= ids.length) {
        won = new Set(ids);
      } else {
        const held = await this.engine.find(QUEUE_TABLE, {
          where: { id: { $in: ids }, status: 'running', locked_by: this.opts.workerId },
          fields: ['id'],
          limit: ids.length,
          context: SYSTEM_CTX,
        });
        won = new Set((held ?? []).map((row: any) => String(row.id)));
      }
    } catch (err) {
      this.logger?.warn?.(failureMessage, err as any);
      if (inFlight) for (const id of ids) inFlight.delete(id);
      // A write that landed before the failure leaves rows `running` under
      // this worker's lease; a sole writer reads again once that lease ends.
      if (this.opts.soleWriter) for (const id of ids) this.unsettledLeases.set(id, leaseUntilMs);
      return [];
    }

    const out: any[] = [];
    for (const row of candidates) {
      const id = String(row.id);
      if (!won.has(id)) { inFlight?.delete(id); continue; }
      out.push({ ...row, status: 'running' });
      if (this.opts.soleWriter) this.unsettledLeases.set(id, leaseUntilMs);
    }
    return out;
  }

  private async dispatch(row: any): Promise<void> {
    const handlers = this.handlers.get(row.queue) ?? [];
    if (handlers.length === 0) {
      // No handler — release lease so another process can pick it up
      await this.releasePending(row.id);
      return;
    }

    const msg: QueueMessage = {
      id: String(row.id),
      data: parseJson(row.payload_json),
      attempts: (row.attempts ?? 0) + 1,
      timestamp: row.created_at ? new Date(row.created_at).getTime() : Date.now(),
    };

    let success = true;
    let lastError: string | undefined;
    const stopRenewing = this.renewLease(String(row.id));
    try {
      for (const h of handlers) {
        try { await h.fn(msg); }
        catch (err) {
          success = false;
          lastError = err instanceof Error ? err.message : String(err);
          this.logger?.warn?.(`DbQueueAdapter: handler failed on ${row.queue}`, err as any);
          break;
        }
      }
    } finally {
      stopRenewing();
    }

    await this.settleRow(row, msg.attempts, success, lastError);
  }

  /**
   * Settle one dispatched row by its handler's verdict: `completed`, or —
   * failed — `dlq` once `attempts` reached its `max_attempts`, else `pending`
   * again on its backoff. Shared by {@link dispatch} and {@link dispatchBatch}.
   */
  private async settleRow(row: any, attempts: number, success: boolean, lastError: string | undefined): Promise<void> {
    const now = this.now();
    if (success) {
      await this.engine.update(QUEUE_TABLE, {
        id: row.id,
        status: 'completed',
        attempts,
        completed_at: now.toISOString(),
        locked_by: null,
        locked_until: null,
        updated_at: now.toISOString(),
      }, { context: SYSTEM_CTX });
      this.settled(row.id);
      return;
    }

    const max = row.max_attempts ?? this.opts.defaultMaxAttempts;
    if (attempts >= max) {
      await this.engine.update(QUEUE_TABLE, {
        id: row.id,
        status: 'dlq',
        attempts,
        last_error: lastError ?? 'unknown error',
        completed_at: now.toISOString(),
        locked_by: null,
        locked_until: null,
        updated_at: now.toISOString(),
      }, { context: SYSTEM_CTX });
      this.settled(row.id);
      return;
    }

    const backoffMs = this.computeBackoff(row, attempts);
    await this.engine.update(QUEUE_TABLE, {
      id: row.id,
      status: 'pending',
      attempts,
      last_error: lastError ?? 'unknown error',
      scheduled_for: new Date(now.getTime() + backoffMs).toISOString(),
      locked_by: null,
      locked_until: null,
      updated_at: now.toISOString(),
    }, { context: SYSTEM_CTX });
    this.settled(row.id);
  }

  /**
   * [#38413] Hand claimed rows of a batch-consumed queue to its handler in
   * one call, renewing every row's lease while it runs, then settle each row
   * by its own outcome: completed rows in set writes ({@link settleCompleted}),
   * a failed row alone ({@link settleRow}). A handler that throws, or answers
   * a number of outcomes other than the number of messages, fails every row
   * of the batch — the same verdict a throwing per-message handler gets.
   */
  private async dispatchBatch(batch: RegisteredBatchHandler, rows: any[]): Promise<void> {
    const messages: QueueMessage[] = rows.map((row) => ({
      id: String(row.id),
      data: parseJson(row.payload_json),
      attempts: (row.attempts ?? 0) + 1,
      timestamp: row.created_at ? new Date(row.created_at).getTime() : Date.now(),
    }));
    const ids = messages.map((m) => m.id);
    for (const id of ids) this.batchInFlight.add(id);
    let outcomes: QueueBatchOutcome[];
    const stopRenewing = this.renewLease(ids);
    try {
      const answered = await batch.fn(messages);
      outcomes = Array.isArray(answered) && answered.length === messages.length
        ? answered
        : messages.map(() => ({
          ok: false as const,
          error: `batch handler answered ${Array.isArray(answered) ? answered.length : 'no list of'} outcome(s) for ${messages.length} message(s)`,
        }));
    } catch (err) {
      this.logger?.warn?.(`DbQueueAdapter: batch handler failed on ${batch.queue}`, err as any);
      outcomes = messages.map(() => ({ ok: false as const, error: err }));
    } finally {
      stopRenewing();
    }
    try {
      // [#38548] Completed rows settle in one write per attempt count (a
      // fresh backlog is one write per batch); a failed row settles alone, on
      // its own backoff, error and dead letter.
      const completedByAttempts = new Map<number, number[]>();
      for (let i = 0; i < rows.length; i++) {
        const outcome = outcomes[i];
        if (outcome?.ok === true) {
          const group = completedByAttempts.get(messages[i]!.attempts) ?? [];
          group.push(i);
          completedByAttempts.set(messages[i]!.attempts, group);
          continue;
        }
        const error = (outcome as { error?: unknown } | undefined)?.error;
        const lastError = error instanceof Error ? error.message : error === undefined ? 'batch handler answered no outcome' : String(error);
        await this.settleOne(batch, rows[i], messages[i]!, false, lastError);
      }
      for (const [attempts, indexes] of completedByAttempts) {
        await this.settleCompleted(batch, indexes.map((i) => rows[i]), indexes.map((i) => messages[i]!), attempts);
      }
    } finally {
      for (const id of ids) this.batchInFlight.delete(id);
    }
  }

  /**
   * One row of a batch through {@link settleRow}. A settling write that
   * throws does not leave the rest of an already-handled batch to the lease
   * reclaim: it is logged and the next row is settled.
   */
  private async settleOne(
    batch: RegisteredBatchHandler,
    row: any,
    message: QueueMessage,
    success: boolean,
    lastError: string | undefined,
  ): Promise<void> {
    try {
      await this.settleRow(row, message.attempts, success, lastError);
    } catch (err) {
      this.logger?.warn?.(`DbQueueAdapter: settling message ${message.id} of ${batch.queue} failed`, err as any);
    }
  }

  /**
   * [#38548] Mark completed rows of a batch that reached the same attempt
   * count in ONE write over their id set, matched as the lease renewal is
   * ({@link renewLease}: `running` under this worker), so a row whose lease
   * was reclaimed underneath keeps the state its new holder gave it. Fewer
   * rows matched than were written is a lease lost while the handler ran,
   * logged as the renewal logs it. A set write that throws falls back to one
   * {@link settleRow} per row, so one bad row does not strand the others.
   */
  private async settleCompleted(
    batch: RegisteredBatchHandler,
    rows: any[],
    messages: QueueMessage[],
    attempts: number,
  ): Promise<void> {
    const ids = messages.map((m) => m.id);
    const now = this.now();
    let res: unknown;
    try {
      res = await this.engine.update(QUEUE_TABLE, {
        status: 'completed',
        attempts,
        completed_at: now.toISOString(),
        locked_by: null,
        locked_until: null,
        updated_at: now.toISOString(),
      }, {
        where: { id: { $in: ids }, status: 'running', locked_by: this.opts.workerId },
        multi: true,
        context: SYSTEM_CTX,
      });
    } catch (err) {
      this.logger?.warn?.(`DbQueueAdapter: settling ${ids.length} completed message(s) of ${batch.queue} in one write failed; settling each`, err as any);
      for (let i = 0; i < rows.length; i++) await this.settleOne(batch, rows[i], messages[i]!, true, undefined);
      return;
    }
    if (typeof res === 'number' && res < ids.length) {
      this.logger?.warn?.('DbQueueAdapter: lease lost while the handler was still running', { queue: batch.queue, ids } as any);
    }
    for (const id of ids) this.settled(id);
  }

  private computeBackoff(row: any, attempt: number): number {
    const base = row.backoff_delay_ms ?? 1000;
    const cap = row.backoff_max_delay_ms ?? undefined;
    if ((row.backoff_type ?? 'exponential') === 'fixed') return base;
    const exp = base * Math.pow(2, Math.max(0, attempt - 1));
    return cap ? Math.min(exp, cap) : exp;
  }

  private async releasePending(id: string): Promise<void> {
    const now = this.now();
    try {
      await this.engine.update(QUEUE_TABLE, {
        id,
        status: 'pending',
        locked_by: null,
        locked_until: null,
        scheduled_for: new Date(now.getTime() + this.opts.pollIntervalMs * 5).toISOString(),
        updated_at: now.toISOString(),
      }, { context: SYSTEM_CTX });
      this.settled(id);
    } catch (err) {
      this.logger?.warn?.('DbQueueAdapter: release failed', err as any);
    }
  }

  private async loadById(id: string): Promise<any | null> {
    const rows = await this.engine.find(QUEUE_TABLE, {
      where: { id },
      limit: 1,
      context: SYSTEM_CTX,
    });
    return rows?.[0] ?? null;
  }

  private rowToRecord(r: any): QueueMessageRecord {
    return {
      id: String(r.id),
      queue: String(r.queue),
      data: parseJson(r.payload_json),
      status: r.status,
      attempts: r.attempts ?? 0,
      maxAttempts: r.max_attempts ?? this.opts.defaultMaxAttempts,
      scheduledFor: r.scheduled_for ?? undefined,
      lockedBy: r.locked_by ?? undefined,
      lockedUntil: r.locked_until ?? undefined,
      lastError: r.last_error ?? undefined,
      idempotencyKey: r.idempotency_key ?? undefined,
      metadata: parseJson(r.metadata_json),
      createdAt: r.created_at ?? nowIso(this.clock),
      updatedAt: r.updated_at ?? undefined,
      completedAt: r.completed_at ?? undefined,
    };
  }

  private now(): Date {
    return this.clock?.now() ?? new Date();
  }
}
