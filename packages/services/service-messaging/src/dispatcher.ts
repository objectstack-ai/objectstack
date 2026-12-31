// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import type { MessagingChannel, MessagingChannelContext, Notification, SendResult } from './channel.js';
import type { AckResult, ClaimedDeliveryRecord, INotificationOutbox, NotificationDeliveryRecord } from './outbox.js';
import { classifyDeliveryAttempt } from './backoff.js';
import { digestHeading, renderDigest, type DigestRenderResult } from './digest-render.js';
import { readNotificationTextKeys, type NotificationTextRenderer } from './notification-text.js';
import type { RecipientResolver } from './recipient-resolver.js';
import { DispatchLoop, deepestRecordChangeChain, runInRecordChangeChain } from '@objectstack/core';

/** Minimal channel-registry surface the dispatcher needs (MessagingService satisfies it). */
export interface ChannelRegistry {
    getChannel(id: string): MessagingChannel | undefined;
}

/** A held lock; `release()` frees it, `isHeld()`/`renew()` mirror the cluster API. */
export interface DispatchLockHandle {
    release(): Promise<void> | void;
    isHeld?(): boolean;
    renew?(ttlMs: number): Promise<void> | void;
}

/** Just the slice of `IClusterService` the dispatcher uses. */
export interface DispatchCluster {
    lock: {
        acquire(key: string, opts: { ttlMs: number; waitMs: number }): Promise<DispatchLockHandle | null>;
    };
}

/**
 * Single-node fallback lock — always grants. Used when no cluster service is
 * registered, so the dispatcher runs correctly (just without cross-node
 * coordination). The per-partition serialization a single process needs is
 * already provided by the `inflightTick` guard + the outbox's atomic claim.
 */
const SINGLE_NODE_CLUSTER: DispatchCluster = {
    lock: {
        async acquire() {
            return { release() {}, isHeld: () => true, renew() {} };
        },
    },
};

export interface NotificationDispatcherLogger {
    warn: (msg: string, meta?: any) => void;
    info?: (msg: string, meta?: any) => void;
}

/**
 * [#17610] Default ceiling of the idle backoff, in ms — see
 * {@link NotificationDispatcherOptions.maxIdleIntervalMs}. It lives with the
 * loop both dispatchers run (#17623) and stays exported from here.
 */
export { DEFAULT_MAX_IDLE_INTERVAL_MS } from '@objectstack/core';

export interface NotificationDispatcherOptions {
    nodeId: string;
    outbox: INotificationOutbox;
    channels: ChannelRegistry;
    /** Context handed to each channel's `send()` (logger). */
    channelContext: MessagingChannelContext;
    /** Cross-node coordination. Defaults to a single-node always-grant lock. */
    cluster?: DispatchCluster;
    partitionCount?: number;
    batchSize?: number;
    /** Tick interval in ms while ticks find work (default 500). */
    intervalMs?: number;
    /**
     * [#17610] Idle backoff ceiling in ms (default {@link DEFAULT_MAX_IDLE_INTERVAL_MS}).
     * Each loop tick that claims nothing doubles the delay before the next one,
     * from `intervalMs` up to this; a tick that claims anything, or a
     * {@link NotificationDispatcher.wake} call, snaps it back to `intervalMs`.
     * A value at or below `intervalMs` disables the backoff.
     *
     * While idle this bounds how late the loop notices a row enqueued by a
     * process this dispatcher does not serve. A deferred row coming due (retry
     * schedule, quiet hours, a digest window) and a crashed node's `in_flight`
     * rows passing `claimTtlMs` are not left to it: with an outbox that answers
     * {@link INotificationOutbox.nextDueAt} the loop sleeps no later than the
     * earliest of them (#29919), so each is taken within one tick of coming
     * due. An outbox without it leaves both to this bound too.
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
    lockTtlMs?: number;
    claimTtlMs?: number;
    rng?: () => number;
    /** Injectable clock (ms) for deterministic tests. Defaults to Date.now. */
    now?: () => number;
    logger?: NotificationDispatcherLogger;
    /** Observability hook fired after every attempt. */
    onAttempt?: (delivery: NotificationDeliveryRecord, success: boolean) => void;
    /**
     * [#24978] Renders a row's snapshotted `keyedText` in its recipient's
     * language before the channel is called — the same instance the messaging
     * service renders the inline fan-out with. Absent, a keyed row is sent as
     * its literal title/body.
     */
    textRenderer?: NotificationTextRenderer;
    /**
     * Judges the recipients of each claimed batch before it is sent
     * ([ADR-0093 D8.1]): the messaging service's own `RecipientResolver`, whose
     * emit-time filter asks the same question. Absent, nothing is judged here.
     */
    recipients?: Pick<RecipientResolver, 'judgeQueued'>;
}

/** The `error` a queued row ends with when its recipient left the organization. */
export const DEPARTED_RECIPIENT_REASON =
    'Not sent: the recipient is no longer a member of the organization this notification belongs to.';

/**
 * NotificationDispatcher (ADR-0030 P1) — drains the `sys_notification_delivery`
 * outbox and sends each row through its channel, retrying with backoff and
 * dead-lettering once the budget is exhausted. Structurally mirrors
 * `WebhookDispatcher`: a timer loop walks `partitionCount` partitions, each
 * guarded by a per-partition cluster lock; within a held partition it claims a
 * batch (`pending → in_flight`), sends, and acks.
 *
 * At-least-once: if a channel send succeeds but the ack write fails, the row
 * reverts to pending after the claim TTL and is re-sent — the inbox channel's
 * receipt write is idempotent-friendly, and downstream channels should be too.
 *
 * ## What an idle tick costs (#17610, #28383)
 *
 * Against an empty outbox one tick is TWO reads, whatever `partitionCount`
 * is: the visibility-timeout reap's "anything expired?" read, and one "anything
 * due?" read across every partition ({@link INotificationOutbox.hasDueWork}).
 * Neither finds a row, so neither the reap's UPDATE nor any partition's claim
 * and digest probe runs. Before #28383 it was `2 + 2 × partitionCount` on a
 * kernel — the reap's predicate UPDATE (a matched-row read plus the write,
 * unconditionally), then a claim probe and a digest probe per partition: 18
 * with the default 8. Before #17610 the reap ran inside both
 * claims of every partition — `2 × partitionCount` identical environment-wide
 * UPDATEs a tick, 16 of the 32 statements a tick issued with the default 8
 * partitions — on a fixed 500 ms interval that never let up, one loop per warm
 * kernel. The loop now also backs off while idle
 * ({@link NotificationDispatcherOptions.maxIdleIntervalMs}), and
 * {@link NotificationDispatcher.wake} — which the messaging service calls when
 * `emit()` enqueues deliveries — runs the next tick at once.
 */
export class NotificationDispatcher {
    private readonly opts: Required<
        Omit<NotificationDispatcherOptions, 'rng' | 'logger' | 'onAttempt' | 'cluster' | 'now' | 'maxIdleIntervalMs' | 'soleWriter' | 'textRenderer' | 'recipients'>
    > &
        Pick<NotificationDispatcherOptions, 'rng' | 'logger' | 'onAttempt' | 'now' | 'textRenderer' | 'recipients'> & { cluster: DispatchCluster };
    /** [#17610, #17623] The timer loop — idle backoff, wake, stop — shared with `HttpDispatcher`. */
    private readonly loop: DispatchLoop;

    constructor(options: NotificationDispatcherOptions) {
        const intervalMs = options.intervalMs ?? 500;
        const lockTtlMs = options.lockTtlMs ?? intervalMs * 5;
        this.opts = {
            nodeId: options.nodeId,
            outbox: options.outbox,
            channels: options.channels,
            channelContext: options.channelContext,
            cluster: options.cluster ?? SINGLE_NODE_CLUSTER,
            partitionCount: options.partitionCount ?? 8,
            batchSize: options.batchSize ?? 32,
            intervalMs,
            lockTtlMs,
            claimTtlMs: options.claimTtlMs ?? lockTtlMs * 2,
            rng: options.rng,
            now: options.now,
            logger: options.logger,
            onAttempt: options.onAttempt,
            textRenderer: options.textRenderer,
            recipients: options.recipients,
        };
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
                this.opts.logger?.warn?.('notification-dispatcher: tick failed', {
                    nodeId: this.opts.nodeId,
                    error: (err as Error)?.message ?? String(err),
                });
            },
        });
    }

    /** Begin the loop; the first tick runs immediately. Idempotent. */
    start(): void {
        this.loop.start();
    }

    /** Stop the loop and drain the in-flight tick. */
    async stop(): Promise<void> {
        await this.loop.stop();
    }

    /**
     * [#17610] Work was just enqueued: tick now and reset the idle backoff.
     *
     * The messaging service calls this after `emit()` enqueues deliveries, so a
     * notification raised in this process never waits out a backed-off
     * interval. A wake that lands while a tick is running queues ONE follow-up
     * tick for the moment it settles — the running tick may already be past the
     * partition the new row hashed into — and every wake in that window
     * collapses into that one. No-op while stopped.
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
        // [#17610] Visibility-timeout recovery ONCE per tick, BEFORE any claim.
        // Its predicate names no partition, so this one run hands every claim
        // below each row that had already expired when the tick began — what
        // reaping inside every claim achieved, less the rows that expire DURING
        // this tick, which the next tick's reap returns. An abandoned claim is
        // still recovered within one tick of `claimTtlMs` passing (one backed-off
        // tick while idle, see `maxIdleIntervalMs`), and the TTL keeps its
        // meaning: a claim is never re-taken before it.
        //
        // No partition lock is needed, and none was ever in force: the reap only
        // moves rows already past their timeout, a claim only takes `pending`
        // rows, and an ack whose claim was reaped matches nothing (commit d9cf78eaa) — while
        // the per-claim reap, run under partition p's lock, was already rewriting
        // rows in every other partition.
        //
        // `reap` is optional on the outbox contract, so a store written before it
        // keeps working: without it every claim keeps reaping as it always did —
        // correct, at the per-claim cost.
        const { outbox } = this.opts;
        let reapedForTick = false;
        if (outbox.reap) {
            await outbox.reap({ claimTtlMs: this.opts.claimTtlMs });
            reapedForTick = true;
        }

        // [#28383] One read across every partition before any partition's two
        // probes. Most ticks find nothing — an idle kernel's every tick — and
        // they used to pay a claim probe and a digest probe per partition to
        // learn it (16 statements with the default 8). `false` ends the tick
        // here: no partition lock is taken and no claim or digest probe runs.
        // `true` runs the full pass below exactly as before, so a tick that has
        // work claims, batches and collapses digests unchanged, for one read
        // more. Asked AFTER the reap, so a row the reap just returned to
        // `pending` counts as due. The read is environment-wide and takes no
        // lock, like the reap: it moves nothing, and the claims it lets through
        // still run under their partition locks.
        //
        // Optional on the outbox contract: a store without it probes every
        // partition, as before.
        if (outbox.hasDueWork && !(await outbox.hasDueWork({}))) return 0;

        const count = this.opts.partitionCount;
        const offset = stableNodeOffset(this.opts.nodeId, count);
        let claimed = 0;
        for (let step = 0; step < count; step++) {
            claimed += await this.runPartition((offset + step) % count, reapedForTick);
        }
        return claimed;
    }

    private clock(): number {
        return this.opts.now?.() ?? Date.now();
    }

    /**
     * Claim and send within one partition's lock. Resolves to the number of rows
     * claimed — 0 when another node holds the lock. `skipReap` is true when this
     * tick already ran the outbox's `reap()`.
     */
    private async runPartition(index: number, skipReap: boolean): Promise<number> {
        const handle = await this.opts.cluster.lock.acquire(`notify.dispatcher.partition.${index}`, {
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
                // [#17610] Reaped once for the whole tick in runTick(), when the
                // outbox has a reap() to run.
                skipReap,
            });
            if (claimed.length > 0) {
                await handle.renew?.(this.opts.lockTtlMs);
                for (const row of await this.sendable(claimed)) {
                    if ((handle.isHeld && !handle.isHeld()) || this.clock() > claimEndsAt) break;
                    // Inside the row's own record-change chain: the send and the ack count on from it.
                    await runInRecordChangeChain(row.recordChangeChain, () => this.processRow(row));
                }
            }

            // P3b-2 digest pass: collapse due batched rows by group. Runs under
            // the same partition lock — a window's rows share a partition (keyed
            // on digest_key), so exactly one node assembles each digest.
            const digestEndsAt = this.clock() + this.opts.claimTtlMs;
            const digestRows = await this.opts.outbox.claimDigest({
                nodeId: this.opts.nodeId,
                limit: this.opts.batchSize,
                partition: { index, count: this.opts.partitionCount },
                claimTtlMs: this.opts.claimTtlMs,
                skipReap,
            });
            if (digestRows.length > 0) {
                await handle.renew?.(this.opts.lockTtlMs);
                for (const group of groupByDigestKey(await this.sendable(digestRows))) {
                    if ((handle.isHeld && !handle.isHeld()) || this.clock() > digestEndsAt) break;
                    // One message for every row, so it is as deep as the deepest of them.
                    await runInRecordChangeChain(
                        deepestRecordChangeChain(group.map((row) => row.recordChangeChain)),
                        () => this.processDigestGroup(group),
                    );
                }
            }
            return claimed.length + digestRows.length;
        } finally {
            await handle.release();
        }
    }

    /**
     * The rows of a claimed batch to send now, judged by one membership read
     * for the whole batch ({@link RecipientResolver.judgeQueued}):
     *
     *  - a row whose recipient is no longer a member of the organization it
     *    names is not sent on any channel. It ends `suppressed`, the terminal
     *    status of a delivery withheld on purpose, with
     *    {@link DEPARTED_RECIPIENT_REASON}, so it is neither retried nor
     *    counted a dead letter;
     *  - a row whose membership could not be read is neither sent nor dropped.
     *    Its claim is left to its visibility timeout, which hands it back to be
     *    asked about again: no attempt is spent on it, so a current member's
     *    notice is late and never lost, and nothing goes out unjudged.
     *
     * Taken row by row, before a digest is grouped: one window can hold notices
     * of several organizations.
     */
    private async sendable(rows: ClaimedDeliveryRecord[]): Promise<ClaimedDeliveryRecord[]> {
        if (!this.opts.recipients) return rows;
        const { departed, unjudged } = await this.opts.recipients.judgeQueued(rows);
        for (const row of departed) {
            await this.ackAttempt(row, { success: false, error: DEPARTED_RECIPIENT_REASON, suppressed: true });
            this.opts.onAttempt?.(row, false);
        }
        return rows.filter((row) => !departed.has(row) && !unjudged.has(row));
    }

    /**
     * Send one collapsed message for a `(recipient, channel, window)` group and
     * ack every row in it with that one outcome. On failure the whole group
     * re-defers together (each row keeps its own backoff via its `attempts`).
     */
    private async processDigestGroup(rows: ClaimedDeliveryRecord[]): Promise<void> {
        const channelName = rows[0].channel;
        const recipient = rows[0].recipientId;
        const channel = this.opts.channels.getChannel(channelName);
        if (!channel) {
            for (const row of rows) {
                await this.ackAttempt(row, { success: false, error: `channel '${channelName}' not registered`, dead: true });
                this.opts.onAttempt?.(row, false);
            }
            return;
        }

        // [#45146] The representative event is the newest row's, whatever order
        // the claim read the rows in: a second attempt names the same event, and
        // one that a late row has joined names a new one, so it is still sent.
        const newest = rows.reduce((a, b) =>
            (b.createdAt === a.createdAt ? b.id > a.id : b.createdAt > a.createdAt) ? b : a);
        const digest = await this.localizedDigest(recipient, rows, newest.organizationId);
        const notification: Notification = {
            notificationId: newest.notificationId,
            organizationId: newest.organizationId,
            topic: newest.topic,
            title: digest.title,
            body: digest.body,
            severity: 'info',
            recipients: [recipient],
            channels: [channelName],
            // No `actorId`: a collapsed group has no single actor, so a digest
            // materializes with `actor_id` null by construction. ⛔ Do not pick
            // the first row's actor — "you caused this" would then be asserted
            // of a message that also carries other people's events.
            payload: { digest: true, count: digest.count, items: digest.items },
        };

        let result: SendResult;
        try {
            result = await channel.send(this.opts.channelContext, { notification, channel: channelName, recipient });
        } catch (err) {
            result = { ok: false, error: (err as Error)?.message ?? String(err) };
        }

        const errorClass = !result.ok && channel.classifyError ? channel.classifyError(result.error) : undefined;
        const now = this.clock();
        for (const row of rows) {
            const ack = classifyDeliveryAttempt(result, errorClass, row.attempts, now, this.opts.rng);
            await this.ackAttempt(row, ack);
            this.opts.onAttempt?.(row, result.ok);
        }
    }

    /**
     * A digest group's collapsed message, its text rendered in the group's ONE
     * recipient's language, with one locale read for the whole group:
     *
     *  - [#24978] each keyed row's title and body, so the items the digest
     *    lists read in that language — a row that carries no keys is listed as
     *    it is;
     *  - [#25015] for a group of two or more, the heading
     *    ({@link digestHeading}), which this service keys from its own
     *    translation bundle, so it is ALWAYS keyed: the group's items and its
     *    heading go to the renderer in one call.
     *
     * With no renderer composed, every row and the heading are their literal
     * text. `organizationId` is the digest's own, the newest row's.
     */
    private async localizedDigest(
        recipient: string,
        rows: ClaimedDeliveryRecord[],
        organizationId: string | undefined,
    ): Promise<DigestRenderResult> {
        const heading = rows.length > 1 ? digestHeading(rows.length) : undefined;
        const renderer = this.opts.textRenderer;
        if (!renderer) return renderDigest(rows, heading?.literal.title);
        const items = rows.map((row) => {
            const p = row.payload ?? {};
            return {
                keys: readNotificationTextKeys(p.keyedText),
                literal: {
                    title: typeof p.title === 'string' ? p.title : '',
                    body: typeof p.body === 'string' ? p.body : '',
                },
            };
        });
        const rendered = await renderer.renderAllFor(recipient, heading ? [...items, heading] : items, organizationId);
        const localized = rows.map((row, i) => items[i].keys
            ? { ...row, payload: { ...row.payload, title: rendered[i].title, body: rendered[i].body } }
            : row);
        return renderDigest(localized, heading ? rendered[rows.length].title : undefined);
    }

    private async processRow(row: ClaimedDeliveryRecord): Promise<void> {
        const channel = this.opts.channels.getChannel(row.channel);
        if (!channel) {
            // No transport for this channel → terminal, observable on the row.
            await this.ackAttempt(row, {
                success: false,
                error: `channel '${row.channel}' not registered`,
                dead: true,
            });
            this.opts.onAttempt?.(row, false);
            return;
        }

        const p = row.payload ?? {};
        // [#24978] Rendered here, at delivery, in this row's recipient's
        // language when the emit keyed its text; the literal snapshot
        // otherwise, read exactly as before.
        const literal = {
            title: typeof p.title === 'string' ? p.title : row.topic ?? '',
            body: typeof p.body === 'string' ? p.body : '',
        };
        const keys = readNotificationTextKeys(p.keyedText);
        const text = keys && this.opts.textRenderer
            ? await this.opts.textRenderer.renderFor(row.recipientId, keys, literal, row.organizationId)
            : literal;
        const notification: Notification = {
            notificationId: row.notificationId,
            organizationId: row.organizationId,
            topic: row.topic,
            title: text.title,
            body: text.body,
            severity: (p.severity as Notification['severity']) ?? 'info',
            recipients: [row.recipientId],
            channels: [row.channel],
            actionUrl: typeof p.actionUrl === 'string' ? p.actionUrl : undefined,
            // Read the actor back off the snapshot `enqueueDeliveries` took —
            // no read of `sys_notification` here, by design.
            actorId: typeof p.actorId === 'string' ? p.actorId : undefined,
            // [#32240] The snapshot's keys, validated above, for a channel that
            // stores the text (the inbox) to keep beside it.
            ...(keys ? { keyedText: keys } : {}),
            payload: p,
        };

        let result: SendResult;
        try {
            result = await channel.send(this.opts.channelContext, {
                notification,
                channel: row.channel,
                recipient: row.recipientId,
            });
        } catch (err) {
            result = { ok: false, error: (err as Error)?.message ?? String(err) };
        }

        const errorClass = !result.ok && channel.classifyError ? channel.classifyError(result.error) : undefined;
        const now = this.clock();
        const ack = classifyDeliveryAttempt(result, errorClass, row.attempts, now, this.opts.rng);
        await this.ackAttempt(row, ack);
        this.opts.onAttempt?.(row, result.ok);
    }

    /**
     * [commit 1a47a5368] Record one attempt's outcome, tolerating the ONE refusal a
     * correct dispatcher can legitimately provoke.
     *
     * `ack()` now refuses a row that is not `in_flight`, and this loop can meet
     * that honestly: a send slower than `claimTtlMs` lets the visibility-timeout
     * reap return the row to `pending` for another node, so by the time we ack,
     * the row is not ours. That is a race we are ALLOWED to lose — the delivery
     * is re-driven by whoever holds the row now, which is what at-least-once
     * means — and the refusal is the outbox correctly declining to overwrite
     * someone else's state.
     *
     * ⛔ What it must not do is abort the tick. The rows still validly claimed
     * by this node are processed after this one; letting a lost race unwind the
     * partition loop would strand every one of them `in_flight` until their own
     * timeouts expire, turning one lost race into a batch-wide delay.
     *
     * Only `DELIVERY_NOT_ELIGIBLE` is absorbed. A store fault is not a lost
     * race and still propagates to `runTick`'s handler.
     */
    private async ackAttempt(row: ClaimedDeliveryRecord, result: AckResult): Promise<void> {
        try {
            // [commit d9cf78eaa] The record is handed back WHOLE: its (claimedBy,
            // claimedAt) pair is the claim credential the store stamped, and
            // the ack's compare-and-set binds it — this loop never needs to
            // know or repeat its own nodeId.
            // In the row's own record-change chain, which a digest group's is not.
            await runInRecordChangeChain(row.recordChangeChain, () => this.opts.outbox.ack(row, result));
        } catch (err) {
            if ((err as { code?: string })?.code !== 'DELIVERY_NOT_ELIGIBLE') throw err;
            this.opts.logger?.warn?.('notification-dispatcher: ack refused, claim no longer held', {
                nodeId: this.opts.nodeId,
                deliveryId: row.id,
                error: (err as Error)?.message ?? String(err),
            });
        }
    }
}

/** Group claimed digest rows by their `digestKey` (insertion order preserved). */
function groupByDigestKey(rows: ClaimedDeliveryRecord[]): ClaimedDeliveryRecord[][] {
    const groups = new Map<string, ClaimedDeliveryRecord[]>();
    for (const r of rows) {
        const key = r.digestKey ?? r.id; // defensive — claimDigest only returns keyed rows
        let g = groups.get(key);
        if (!g) { g = []; groups.set(key, g); }
        g.push(r);
    }
    return [...groups.values()];
}

/** Spread the starting partition per node so contention rotates fairly. */
function stableNodeOffset(nodeId: string, partitionCount: number): number {
    let h = 0;
    for (let i = 0; i < nodeId.length; i++) h = (h * 31 + nodeId.charCodeAt(i)) | 0;
    return Math.abs(h) % partitionCount;
}
