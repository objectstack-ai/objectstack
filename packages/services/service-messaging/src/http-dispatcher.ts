// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { DispatchCluster, DispatchLockHandle } from './dispatcher.js';
import { DispatchLoop, runInRecordChangeChain } from '@objectstack/core';
import { defaultEgressGuard, type EgressGuard } from '@objectstack/core/egress';
import { classifyAttempt, sendOnce, type FetchImpl } from './http-sender.js';
import type { HttpAckResult, HttpClaimCredential, HttpDelivery, IHttpOutbox } from './http-outbox.js';

/**
 * HttpDispatcher (ADR-0018 M3) — drains the generic outbound-HTTP outbox
 * (`sys_http_delivery`) and POSTs each row, retrying with backoff and
 * dead-lettering once the budget is exhausted.
 *
 * Structurally identical to `NotificationDispatcher` / `WebhookDispatcher`: a
 * timer loop walks `partitionCount` partitions, each guarded by a
 * per-partition cluster lock; within a held partition it claims a batch
 * (`pending → in_flight`), sends, and acks. Partition affinity is on the
 * delivery's `refId`, preserving in-order delivery per source anchor.
 *
 * At-least-once: if the POST succeeds but the ack write fails, the row reverts
 * to pending after the claim TTL and is re-posted. Receivers MUST be idempotent
 * on the `X-Objectstack-Delivery` (== row id) header.
 *
 * A send that outruns the claim TTL can be reaped and re-claimed — by another
 * node, or by this one — while it is still on the wire. Its ack hands the store
 * the claim credential this node's `claim()` stamped, so the outcome is written
 * only while that claim still holds the row; a lost claim's ack is refused,
 * logged and absorbed, never written over the live attempt (#17634).
 *
 * ## What an idle tick costs (#17623, #28383)
 *
 * Against an empty outbox one tick is TWO reads, whatever `partitionCount` is:
 * the reap's "anything expired?" read and one "anything due?" read across every
 * partition ({@link IHttpOutbox.hasDueWork}); neither finds a row, so neither
 * the reap's UPDATE nor any partition's candidate probe runs. Before #28383 it
 * was `2 + partitionCount` on a kernel — the reap's predicate UPDATE (a
 * matched-row read plus the write, unconditionally), then a candidate probe per
 * partition: 10 with the default 8. Before #17623 the reap opened every partition's claim —
 * `partitionCount` identical environment-wide UPDATEs a tick, 8 of the 16
 * statements a tick issued with the default 8 partitions — on a fixed 500 ms
 * interval that never let up, one loop per warm kernel: the shape #17610 had
 * just removed from `NotificationDispatcher`. Both dispatchers now run the same
 * {@link DispatchLoop}, which backs off while idle
 * ({@link HttpDispatcherOptions.maxIdleIntervalMs}); {@link HttpDispatcher.wake}
 * — which the messaging service calls when `enqueueHttp()` or
 * `redeliverHttp()` leaves a row pending — runs the next tick at once.
 */

const SINGLE_NODE_CLUSTER: DispatchCluster = {
    lock: {
        async acquire() {
            return { release() {}, isHeld: () => true, renew() {} };
        },
    },
};

export interface HttpDispatcherLogger {
    warn: (msg: string, meta?: any) => void;
    info?: (msg: string, meta?: any) => void;
}

export interface HttpDispatcherOptions {
    /** Stable id identifying this dispatcher node. */
    nodeId: string;
    /** Outbox backend. */
    outbox: IHttpOutbox;
    /** Cross-node coordination. Defaults to a single-node always-grant lock. */
    cluster?: DispatchCluster;
    /** Partitions to split work across (must match the outbox's). Default 8. */
    partitionCount?: number;
    /** Max rows to claim from each partition per tick. Default 32. */
    batchSize?: number;
    /** Tick interval in ms while ticks find work. Default 500. */
    intervalMs?: number;
    /**
     * [#17623] Idle backoff ceiling in ms (default `DEFAULT_MAX_IDLE_INTERVAL_MS`,
     * 30 s — the notification dispatcher's). Each loop tick that claims nothing
     * doubles the delay before the next one, from `intervalMs` up to this; a
     * tick that claims anything, or a {@link HttpDispatcher.wake} call, snaps it
     * back to `intervalMs`. A value at or below `intervalMs` disables the backoff.
     *
     * While idle this bounds how late the loop notices a row enqueued by a
     * process this dispatcher does not serve. A retry coming due and a crashed
     * node's `in_flight` rows passing `claimTtlMs` are not left to it: with an
     * outbox that answers {@link IHttpOutbox.nextDueAt} the loop sleeps no
     * later than the earliest of them (#29919), so each is taken within one
     * tick of coming due. An outbox without it leaves both to this bound too.
     */
    maxIdleIntervalMs?: number;
    /**
     * [#29919] No other process writes this dispatcher's outbox — every row is
     * enqueued in this process, which wakes the dispatcher (a hosted tenant
     * kernel: one kernel per tenant database). An idle tick then sleeps straight
     * to the next due time or the ceiling instead of re-running the backoff's
     * ramp from `intervalMs`, which only ever bought latency on rows another
     * process wrote. Default `false`.
     */
    soleWriter?: boolean;
    /** Per-partition lock TTL. Default = 5 × intervalMs. */
    lockTtlMs?: number;
    /** Visibility timeout for claimed rows. Default = 2 × lockTtlMs. */
    claimTtlMs?: number;
    /**
     * The outbound-request guard every delivery connects through (the
     * messaging plugin passes the one it installed). Omitted, the process's
     * default guard for `OS_EGRESS_ALLOWED_TARGETS` — constructing a
     * dispatcher with a malformed allowlist throws.
     */
    egress?: EgressGuard;
    /**
     * Replace the guarded fetch outright — tests only. A dispatcher given
     * this sends without the outbound-request guard, so it is outside the
     * rule; nothing in the platform passes it.
     */
    fetchImpl?: FetchImpl;
    /** RNG override for the retry-jitter schedule (tests). */
    rng?: () => number;
    /** Injectable clock (ms) for deterministic tests. Defaults to Date.now. */
    now?: () => number;
    /** Logger callback (optional). */
    logger?: HttpDispatcherLogger;
    /** Hook fired after every attempt — observability hook. */
    onAttempt?: (delivery: HttpDelivery, success: boolean) => void;
}

export class HttpDispatcher {
    private readonly opts: Required<
        Omit<HttpDispatcherOptions, 'fetchImpl' | 'rng' | 'logger' | 'onAttempt' | 'cluster' | 'now' | 'maxIdleIntervalMs' | 'soleWriter' | 'egress'>
    > &
        Pick<HttpDispatcherOptions, 'fetchImpl' | 'rng' | 'logger' | 'onAttempt' | 'now'> & {
            cluster: DispatchCluster;
        };
    /** [#17623] The timer loop — idle backoff, wake, stop — shared with `NotificationDispatcher`. */
    private readonly loop: DispatchLoop;
    /** The guard the default fetch sends through. */
    private readonly egress: EgressGuard;

    constructor(options: HttpDispatcherOptions) {
        const intervalMs = options.intervalMs ?? 500;
        const lockTtlMs = options.lockTtlMs ?? intervalMs * 5;
        this.opts = {
            nodeId: options.nodeId,
            outbox: options.outbox,
            cluster: options.cluster ?? SINGLE_NODE_CLUSTER,
            partitionCount: options.partitionCount ?? 8,
            batchSize: options.batchSize ?? 32,
            intervalMs,
            lockTtlMs,
            claimTtlMs: options.claimTtlMs ?? lockTtlMs * 2,
            fetchImpl: options.fetchImpl,
            rng: options.rng,
            now: options.now,
            logger: options.logger,
            onAttempt: options.onAttempt,
        };
        this.egress = options.egress ?? defaultEgressGuard();
        const { outbox } = options;
        this.loop = new DispatchLoop({
            intervalMs,
            maxIdleIntervalMs: options.maxIdleIntervalMs,
            soleWriter: options.soleWriter,
            // [#29919] Read once per idle streak; an outbox without the read
            // leaves the loop on its backoff alone. An injected clock's answer
            // is re-based onto the loop's (`Date.now()`).
            nextDueAt: outbox.nextDueAt
                ? async () => {
                    const now = this.opts.now?.();
                    const due = await outbox.nextDueAt!({ claimTtlMs: this.opts.claimTtlMs, now });
                    return due === null || now === undefined ? due : Date.now() + (due - now);
                }
                : undefined,
            runTick: () => this.runTick(),
            onTickError: (err) => {
                this.opts.logger?.warn?.('http-dispatcher: tick failed', {
                    nodeId: this.opts.nodeId,
                    error: (err as Error)?.message ?? String(err),
                });
            },
        });
    }

    /** Begin the loop; the first tick runs immediately. Safe to call once; subsequent calls are no-ops. */
    start(): void {
        this.loop.start();
    }

    /** Stop the loop and wait for the in-flight tick to drain. */
    async stop(): Promise<void> {
        await this.loop.stop();
    }

    /**
     * [#17623] Work was just written: tick now and reset the idle backoff.
     *
     * The messaging service calls this after `enqueueHttp()` enqueues a
     * delivery and after `redeliverHttp()` resets one, so a callout raised in
     * this process never waits out a backed-off interval. A wake that lands
     * while a tick is running queues ONE follow-up tick for the moment it
     * settles — the running tick may already be past the partition the row
     * hashed into — and every wake in that window collapses into that one.
     * No-op while stopped.
     */
    wake(): void {
        this.loop.wake();
    }

    /** Run one full tick (the reap, then all partitions). Exposed for deterministic tests. */
    async tick(): Promise<void> {
        await this.runTick();
    }

    /** One full pass: the reap, then every partition. Resolves to the rows claimed. */
    private async runTick(): Promise<number> {
        // [#17623] Visibility-timeout recovery ONCE per tick, BEFORE any claim —
        // the arrangement #17610 made for notifications. The reap's predicate
        // names no partition, so this one run hands every claim below each row
        // that had already expired when the tick began: what reaping inside every
        // partition's claim achieved, less the rows that expire DURING this tick,
        // which the next tick's reap returns. An abandoned claim is still
        // recovered within one tick of `claimTtlMs` passing (one backed-off tick
        // while idle, see `maxIdleIntervalMs`), and never before its TTL.
        //
        // No partition lock is needed, and none was ever in force: the per-claim
        // reap, run under partition p's lock, was already rewriting expired rows
        // in every other partition. The reap moves only rows past their timeout
        // and a claim takes only `pending` rows, so running it here opens no
        // interleaving the claim TTL did not already allow.
        //
        // `reap` is optional on the outbox contract, so a store written before it
        // keeps working: without it every claim keeps reaping as it always did —
        // correct, at the per-claim cost.
        const { outbox } = this.opts;
        let reapedForTick = false;
        if (outbox.reap) {
            await outbox.reap({ claimTtlMs: this.opts.claimTtlMs, now: this.opts.now?.() });
            reapedForTick = true;
        }

        // [#28383] One read across every partition before any partition's
        // probe — `NotificationDispatcher.runTick`'s arrangement, with the
        // reasoning stated there. An idle tick used to pay one candidate probe
        // per partition (8 with the default) to learn there was nothing to do.
        // A store without `hasDueWork` probes every partition, as before.
        if (outbox.hasDueWork && !(await outbox.hasDueWork({ now: this.opts.now?.() }))) return 0;

        const partitionCount = this.opts.partitionCount;
        const offset = stableNodeOffset(this.opts.nodeId, partitionCount);
        let claimed = 0;
        for (let step = 0; step < partitionCount; step++) {
            const i = (offset + step) % partitionCount;
            claimed += await this.runPartition(i, reapedForTick);
        }
        return claimed;
    }

    private clock(): number {
        return this.opts.now?.() ?? Date.now();
    }

    /**
     * Claim and POST within one partition's lock. Resolves to the number of rows
     * claimed — 0 when another node holds the lock. `skipReap` is true when this
     * tick already ran the outbox's `reap()`.
     */
    private async runPartition(index: number, skipReap: boolean): Promise<number> {
        const key = `http.dispatcher.partition.${index}`;
        const handle: DispatchLockHandle | null = await this.opts.cluster.lock.acquire(key, {
            ttlMs: this.opts.lockTtlMs,
            waitMs: 0,
        });
        if (!handle) return 0;

        try {
            // [#45146] Once the claim has ended another server may send these
            // rows, so none is begun past it. Taken before the claim, so it is
            // never later than the claim's own end.
            const claimEndsAt = this.clock() + this.opts.claimTtlMs;
            const claimed = await this.opts.outbox.claim({
                nodeId: this.opts.nodeId,
                limit: this.opts.batchSize,
                partition: { index, count: this.opts.partitionCount },
                claimTtlMs: this.opts.claimTtlMs,
                now: this.opts.now?.(),
                // [#17623] Reaped once for the whole tick in runTick(), when the
                // outbox has a reap() to run.
                skipReap,
            });
            if (claimed.length === 0) return 0;
            await handle.renew?.(this.opts.lockTtlMs);
            for (const row of claimed) {
                if ((handle.isHeld && !handle.isHeld()) || this.clock() > claimEndsAt) break;
                // Inside the row's own record-change chain: the call and the ack count on from it.
                await runInRecordChangeChain(row.recordChangeChain, () => this.processRow(row));
            }
            return claimed.length;
        } finally {
            await handle.release();
        }
    }

    private async processRow(row: HttpDelivery): Promise<void> {
        // Every delivery connects through the egress guard, judged for the
        // row's own source and organization — never a bare fetch.
        const fetchImpl: FetchImpl =
            this.opts.fetchImpl
            ?? ((url, init) => this.egress.fetch(url, init, { source: row.source, organizationId: row.organizationId }));
        const outcome = await sendOnce(row, fetchImpl);
        const result = classifyAttempt(outcome, row.attempts, this.clock(), this.opts.rng);
        await this.ackAttempt(row, result);
        this.opts.onAttempt?.(row, result.success);
    }

    /**
     * [#17634] Record one attempt's outcome with the claim credential this
     * node's `claim()` stamped on the row, tolerating the ONE refusal a correct
     * dispatcher can legitimately provoke — `NotificationDispatcher.ackAttempt`'s
     * shape (commits 1a47a5368, d9cf78eaa).
     *
     * A send slower than `claimTtlMs` lets the visibility-timeout reap return the
     * row to `pending`, and another node — or this one, on a later tick —
     * re-claims it. By the time this ack runs the row is not ours: a race we are
     * ALLOWED to lose, because whoever holds the row now re-drives the delivery
     * (at-least-once), and the store's refusal is it correctly declining to write
     * our outcome over that live attempt. So the refusal is logged and absorbed.
     * ⛔ It must not abort the tick: the rows still validly claimed by this node
     * come after this one, and unwinding the partition loop would strand each of
     * them `in_flight` until its own timeout. Only `DELIVERY_NOT_ELIGIBLE` is
     * absorbed; a store fault still propagates.
     */
    private async ackAttempt(row: HttpDelivery, result: HttpAckResult): Promise<void> {
        try {
            // The row IS the record `claim()` returned, so its (claimedBy,
            // claimedAt) pair is the credential — handed back whole, never
            // rebuilt from this node's id. A store written before the parameter
            // ignores it; a store that honours it re-checks it at run time.
            await this.opts.outbox.ack(row.id, result, row as HttpClaimCredential);
        } catch (err) {
            if ((err as { code?: string })?.code !== 'DELIVERY_NOT_ELIGIBLE') throw err;
            this.opts.logger?.warn?.('http-dispatcher: ack refused, claim no longer held', {
                nodeId: this.opts.nodeId,
                deliveryId: row.id,
                error: (err as Error)?.message ?? String(err),
            });
        }
    }
}

/** Spread starting partition per node so nodes don't serialise on partition 0. */
function stableNodeOffset(nodeId: string, partitionCount: number): number {
    let h = 0;
    for (let i = 0; i < nodeId.length; i++) {
        h = (h * 31 + nodeId.charCodeAt(i)) | 0;
    }
    return Math.abs(h) % partitionCount;
}
