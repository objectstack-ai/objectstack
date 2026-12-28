// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { randomUUID } from 'node:crypto';
import { currentRecordChangeChain, readRecordChangeChain, type RecordChangeChain } from '@objectstack/core';
import type { IDataEngine } from '@objectstack/spec/contracts';
import type {
    AckResult,
    ClaimedDeliveryRecord,
    ClaimOptions,
    DeliveryStatus,
    EnqueueDeliveryInput,
    INotificationOutbox,
    NotificationDeliveryRecord,
    ReapOptions,
    DueWorkOptions,
    NextDueOptions,
} from './outbox.js';
import { hashPartition } from './backoff.js';
import { toEpochMs } from './audit-timestamp.js';
import { claimPerRecordChangeChain, type ChainedCandidate } from './delivery-record-change-chain.js';
import { earliestDueAt } from './next-due.js';
import {
    DISPATCHER_SYSTEM_CONTEXT,
    OUTBOX_SYSTEM_CONTEXT,
    dispatcherAckCasOptions,
    dispatcherSweepOptions,
} from './outbox-dispatcher-scope.js';
import {
    NotificationAckError,
    notificationAckLostClaimMessage,
    notificationAckNoCredentialMessage,
    notificationAckNotClaimedMessage,
} from './outbox.js';

export const DELIVERY_OBJECT = 'sys_notification_delivery';

export interface SqlNotificationOutboxOptions {
    /** Total partitions — MUST match the dispatcher's `partitionCount`. */
    partitionCount: number;
    /** Object name override (default {@link DELIVERY_OBJECT}). */
    objectName?: string;
}

/**
 * [#46524] An outbox that can write a delivery whose key the caller knows no
 * row can carry yet. ⛔ Not a member of {@link INotificationOutbox}: an outbox
 * without it is asked through `enqueue`, which looks first.
 *
 * @internal For this package's own fan-out; no part of its public contract.
 */
export interface NewDeliveryOutbox {
    /**
     * `enqueue` without the look before the insert. ⛔ Only for the first
     * delivery to a `(recipient, channel)` of an event the caller has just
     * written itself: a store that does not enforce the unique index would
     * keep a second row.
     */
    enqueueNew(input: EnqueueDeliveryInput): Promise<string>;
}

interface DeliveryRow {
    id: string;
    notification_id: string;
    recipient_id: string;
    recipient_user_id?: string | null;
    channel: string;
    topic?: string | null;
    payload?: unknown; // json column — engine returns object or string per driver
    organization_id?: string | null;
    partition_key: number;
    status: DeliveryStatus;
    attempts: number;
    claimed_by?: string | null;
    claimed_at?: number | null;
    next_attempt_at?: number | null;
    last_attempted_at?: number | null;
    error?: string | null;
    digest_key?: string | null;
    record_change_chain?: RecordChangeChain | string | null; // json column, as `payload`
    // Builtin audit columns (native TIMESTAMP on Postgres/MySQL): WRITTEN as
    // `Date`s. Read-back form is dialect-dependent (epoch-ms on SQLite, a
    // `Date`/ISO string on Postgres); `toRecord` normalises via `toEpochMs`.
    created_at: number | string | Date;
    updated_at: number | string | Date;
}

/**
 * Durable {@link INotificationOutbox} over ObjectQL — the production store.
 * Driver-agnostic (no `FOR UPDATE SKIP LOCKED`): safety comes from the
 * dispatcher's per-partition cluster lock plus the atomic
 * `UPDATE … WHERE status='pending'` claim. `partition_key` is precomputed on
 * enqueue (ObjectQL has no portable `hash()` in WHERE). Mirrors
 * `SqlWebhookOutbox`.
 *
 * **No UPDATE here writes `updated_at`** (#4765). ObjectQL's builtin
 * `sys_stamp_audit_update` hook stamps it on every update unconditionally, and
 * `updated_at` is `readonly`, so a caller-supplied value is stripped by
 * `stripReadonlyFields` (#2948) before it reaches the driver — with a WARN per
 * call. The visibility-timeout reap was an unconditional UPDATE that ran whether
 * or not a row was stale (#28383 now reads first) — `reap()`, and `claim()` /
 * `claimDigest()` unless told `skipReap` — and while every claim path ran it per partition, an idle dev
 * server's three claim paths × 8 partitions × a 500 ms dispatcher tick spammed
 * 48 identical warnings a second and drowned the console. Writing the column was already a no-op
 * (stripped, then re-stamped); passing it as epoch-ms would also have been the
 * wrong shape for a native TIMESTAMP column (see `toEpochMs`) had it ever
 * survived the strip. Leave it to the platform.
 */
export class SqlNotificationOutbox implements INotificationOutbox, NewDeliveryOutbox {
    private readonly objectName: string;
    private readonly partitionCount: number;

    constructor(private readonly engine: IDataEngine, opts: SqlNotificationOutboxOptions) {
        if (opts.partitionCount <= 0) throw new Error('SqlNotificationOutbox: partitionCount must be > 0');
        this.objectName = opts.objectName ?? DELIVERY_OBJECT;
        this.partitionCount = opts.partitionCount;
    }

    async enqueue(input: EnqueueDeliveryInput): Promise<string> {
        return (await this.deliveryOf(input)) ?? this.enqueueNew(input);
    }

    /** The id of the delivery that holds `input`'s dedup key, if one does. */
    private async deliveryOf(input: EnqueueDeliveryInput): Promise<string | undefined> {
        // The explicit system opt-in on every call of the producer side — see
        // OUTBOX_SYSTEM_CONTEXT.
        const row = await this.engine.findOne(
            this.objectName,
            {
                where: {
                    notification_id: input.notificationId,
                    recipient_id: input.recipientId,
                    channel: input.channel,
                },
                fields: ['id'],
            },
            { context: OUTBOX_SYSTEM_CONTEXT },
        );
        return row?.id ? String(row.id) : undefined;
    }

    /** @internal See {@link NewDeliveryOutbox}. */
    async enqueueNew(input: EnqueueDeliveryInput): Promise<string> {
        const id = randomUUID();
        // `Date`, not epoch-ms: `created_at` / `updated_at` are native TIMESTAMP
        // columns and a real timestamp column rejects a bare number on Postgres.
        const now = new Date();
        const row: DeliveryRow = {
            id,
            notification_id: input.notificationId,
            recipient_id: input.recipientId,
            recipient_user_id: input.recipientUserId ?? null,
            channel: input.channel,
            topic: input.topic ?? null,
            payload: input.payload ?? {},
            organization_id: input.organizationId ?? null,
            // Digest rows partition by their group key so a window's rows land in
            // one partition and a single node collapses them under its lock.
            partition_key: hashPartition(input.digestKey ?? input.notificationId, this.partitionCount),
            status: 'pending',
            attempts: 0,
            // Deferred dispatch (quiet-hours / digest, P3): claim() skips pending
            // rows whose next_attempt_at is in the future.
            next_attempt_at: input.notBefore ?? null,
            digest_key: input.digestKey ?? null,
            record_change_chain: currentRecordChangeChain() ?? null,
            created_at: now,
            updated_at: now,
        };
        try {
            await this.engine.insert(this.objectName, row, { context: OUTBOX_SYSTEM_CONTEXT });
            return id;
        } catch (err) {
            // Unique-index collision (dedup race) → return the winner.
            const winner = await this.deliveryOf(input);
            if (winner) return winner;
            throw err;
        }
    }

    async reap(opts: ReapOptions): Promise<void> {
        await this.reapExpired(opts.now ?? Date.now(), opts.claimTtlMs);
    }

    /**
     * [#28383] One read across every partition: is any `pending` row due? The
     * predicate is {@link claim}'s and {@link claimDigest}'s with their two
     * `digest_key` arms and their partition term dropped, so it answers `true`
     * exactly when at least one of the `2 × partitionCount` probes an idle tick
     * used to issue would have found a row.
     */
    async hasDueWork(opts: DueWorkOptions): Promise<boolean> {
        const now = opts.now ?? Date.now();
        const due = await this.engine.find(this.objectName, {
            where: {
                status: 'pending',
                $or: [{ next_attempt_at: null }, { next_attempt_at: { $lte: now } }],
            },
            fields: ['id'],
            limit: 1,
        }, { context: DISPATCHER_SYSTEM_CONTEXT });
        return due.length > 0;
    }

    /**
     * [#29919] Two reads, asked only after a tick that found nothing: the
     * earliest future `next_attempt_at` of a `pending` row — every deferred
     * row, batched (digest window) or not, in any partition — and the oldest
     * `in_flight` claim, on the reaper's `status, claimed_at` index. The first
     * sorts the deferred `pending` rows; there are none on an idle outbox.
     */
    async nextDueAt(opts: NextDueOptions): Promise<number | null> {
        const now = opts.now ?? Date.now();
        const deferred = await this.engine.find(this.objectName, {
            where: { status: 'pending', next_attempt_at: { $gt: now } },
            fields: ['next_attempt_at'],
            orderBy: [{ field: 'next_attempt_at', order: 'asc' }],
            limit: 1,
        }, { context: DISPATCHER_SYSTEM_CONTEXT });
        const claimed = await this.engine.find(this.objectName, {
            where: { status: 'in_flight' },
            fields: ['claimed_at'],
            orderBy: [{ field: 'claimed_at', order: 'asc' }],
            limit: 1,
        }, { context: DISPATCHER_SYSTEM_CONTEXT });
        return earliestDueAt(deferred[0]?.next_attempt_at, claimed[0]?.claimed_at, opts.claimTtlMs);
    }

    async claim(opts: ClaimOptions): Promise<ClaimedDeliveryRecord[]> {
        const now = opts.now ?? Date.now();

        // 1. Reap stale in_flight rows (visibility-timeout recovery) — unless the
        //    caller already ran `reap()` for this pass (#17610).
        if (!opts.skipReap) await this.reapExpired(now, opts.claimTtlMs);

        // 2. Candidate ids: ready pending rows in our partition. Batched (digest)
        //    rows are excluded — they drain via claimDigest so they collapse.
        const partitionFilter = opts.partition ? { partition_key: opts.partition.index } : {};
        const candidates = await this.engine.find(this.objectName, {
            where: {
                status: 'pending',
                digest_key: null,
                ...partitionFilter,
                $or: [{ next_attempt_at: null }, { next_attempt_at: { $lte: now } }],
            },
            fields: ['id', 'record_change_chain'],
            limit: opts.limit,
        }, { context: DISPATCHER_SYSTEM_CONTEXT });
        if (!candidates.length) return [];
        const ids = (candidates as Array<{ id: string }>).map((c) => c.id);

        // 3. Atomic claim — WHERE status='pending' rejects rows another worker took.
        await claimPerRecordChangeChain(candidates as ChainedCandidate[], (chained) => this.engine.update(
            this.objectName,
            { status: 'in_flight', claimed_by: opts.nodeId, claimed_at: now },
            // Environment-wide by design: the dispatcher drains every
            // organization's queue. Warrant in `outbox-dispatcher-scope.ts`.
            { ...dispatcherSweepOptions({ id: { $in: chained }, status: 'pending' }), context: DISPATCHER_SYSTEM_CONTEXT },
        ));

        // 4. Read back only the rows we own, with the credential as stored.
        return this.readBackClaimed(ids, opts.nodeId);
    }

    async claimDigest(opts: ClaimOptions): Promise<ClaimedDeliveryRecord[]> {
        const now = opts.now ?? Date.now();

        // 1. Reap stale in_flight (same as claim).
        if (!opts.skipReap) await this.reapExpired(now, opts.claimTtlMs);

        // 2. All DUE batched rows in our partition — a window is claimed whole, so
        //    we don't apply `limit` (a generous cap guards a pathological backlog).
        const partitionFilter = opts.partition ? { partition_key: opts.partition.index } : {};
        const candidates = await this.engine.find(this.objectName, {
            where: {
                status: 'pending',
                digest_key: { $ne: null },
                ...partitionFilter,
                $or: [{ next_attempt_at: null }, { next_attempt_at: { $lte: now } }],
            },
            fields: ['id', 'record_change_chain'],
            limit: 10000,
        }, { context: DISPATCHER_SYSTEM_CONTEXT });
        if (!candidates.length) return [];
        const ids = (candidates as Array<{ id: string }>).map((c) => c.id);

        // 3. Atomic claim.
        await claimPerRecordChangeChain(candidates as ChainedCandidate[], (chained) => this.engine.update(
            this.objectName,
            { status: 'in_flight', claimed_by: opts.nodeId, claimed_at: now },
            // Environment-wide by design: the dispatcher drains every
            // organization's queue. Warrant in `outbox-dispatcher-scope.ts`.
            { ...dispatcherSweepOptions({ id: { $in: chained }, status: 'pending' }), context: DISPATCHER_SYSTEM_CONTEXT },
        ));

        // 4. Read back the rows we own — same credential as claim().
        return this.readBackClaimed(ids, opts.nodeId);
    }

    /**
     * Step 4 of {@link claim} / {@link claimDigest}: the rows the claiming
     * UPDATE just took, each carrying its claim credential **as the store
     * holds it**.
     *
     * `claimedAt` is the `claimed_at` value read back from the row, never the
     * `now` this process wrote. A numeric column does not have to round-trip
     * an epoch-ms value exactly: a Postgres table created while the `number`
     * arm still mapped to `real` (IEEE-754 binary32) stores `now` rounded to a
     * float32 step (131 072 ms at today's magnitude) and reads back a nearby
     * decimal, so a credential holding `now` never equals the stored value,
     * every `ack()` is refused as a lost claim, and the row is re-sent after
     * each reap. The value the store returned compares equal to every later
     * read of the same cell, and binds back to the same stored value in the
     * compare-and-set, whatever numeric type holds it.
     *
     * That is also why `claimed_at` is not in the WHERE: an equality between
     * the column and the client's `now` holds only when the store coerces the
     * comparand to the column's own type. The rows are identified by exact
     * predicates instead — candidate id, holder, status. Every candidate was
     * `pending` when step 2 read it, so a candidate now `in_flight` under
     * `nodeId` was taken by this call's UPDATE: a node runs one claim at a
     * time (the dispatcher's ticks never overlap, and `claim` / `claimDigest`
     * split the rows on `digest_key`). And the credential read here still
     * tells this claim from any earlier one on the same row: a re-claim needs
     * a reap first, the reap needs the stored instant to be older than
     * `now - claimTtlMs` on the same column, and the re-claim then stores a
     * later instant.
     */
    private async readBackClaimed(ids: string[], nodeId: string): Promise<ClaimedDeliveryRecord[]> {
        const claimed = (await this.engine.find(this.objectName, {
            where: { id: { $in: ids }, claimed_by: nodeId, status: 'in_flight' },
        }, { context: DISPATCHER_SYSTEM_CONTEXT })) as DeliveryRow[];
        // `claimed_at` is non-null on an `in_flight` row: every write that sets
        // `in_flight` sets it, and every write that clears it leaves `in_flight`.
        return claimed.map((r) => ({ ...this.toRecord(r), claimedBy: nodeId, claimedAt: r.claimed_at as number }));
    }

    async ack(claimed: ClaimedDeliveryRecord, result: AckResult): Promise<void> {
        const id = claimed.id;
        // [commit d9cf78eaa] The runtime half of the ClaimedDeliveryRecord contract, for
        // JS callers and casts: a record with no claim credential was not
        // handed out by claim()/claimDigest() and is refused before any IO.
        if (typeof claimed.claimedBy !== 'string' || typeof claimed.claimedAt !== 'number') {
            throw new NotificationAckError(notificationAckNoCredentialMessage(id), 'DELIVERY_NOT_ELIGIBLE');
        }
        // Every call of the ack carries the dispatcher's opt-in — see
        // DISPATCHER_SYSTEM_CONTEXT.
        const current = (await this.engine.findOne(this.objectName, {
            where: { id },
            fields: ['status', 'attempts', 'claimed_by', 'claimed_at'],
        }, { context: DISPATCHER_SYSTEM_CONTEXT })) as {
            status?: DeliveryStatus;
            attempts?: number;
            claimed_by?: string | null;
            claimed_at?: number | null;
        } | null;
        // An id matching no row is not a contract violation: no state to
        // corrupt, no claim to lose. Declared on the interface, unchanged.
        if (!current) return;
        // [commit 1a47a5368] Precondition, half one: the loud, deterministic refusal for
        // a row that is not claimed at all — the ack-as-cancel trap. Refused
        // BEFORE any write, so a refused ack leaves the row byte-identical.
        if (current.status !== 'in_flight') {
            throw new NotificationAckError(
                notificationAckNotClaimedMessage(id, current.status ?? 'unknown'),
                'DELIVERY_NOT_ELIGIBLE',
            );
        }
        // [commit d9cf78eaa] Ownership, read half: the row is claimed, but not by the
        // claim this record came from — reaped and re-claimed while the send
        // ran (`status = 'in_flight'` alone matches B's live attempt, which is
        // exactly the overwrite the card measured). Deterministic refusal
        // before any write; the SAME test is re-stated in the conditional
        // write below, which is the half that actually holds under the race.
        // Both sides of the `claimed_at` test are reads of the same cell —
        // `claimedAt` is the value `claim()` read back (`readBackClaimed`) —
        // so it is exact on any numeric column, a lossy `real` one included.
        if (current.claimed_by !== claimed.claimedBy || current.claimed_at !== claimed.claimedAt) {
            throw new NotificationAckError(
                notificationAckLostClaimMessage(id, current.status ?? 'unknown'),
                'DELIVERY_NOT_ELIGIBLE',
            );
        }

        const now = Date.now();
        let status: DeliveryStatus;
        let nextAttemptAt: number | null = null;
        let error: string | null = null;

        if (result.success) {
            status = 'success';
        } else if (result.suppressed) {
            status = 'suppressed';
            error = result.error ?? null;
        } else if (result.dead) {
            status = 'dead';
            error = result.error ?? null;
        } else {
            status = 'pending';
            nextAttemptAt = result.nextAttemptAt ?? null;
            error = result.error ?? null;
        }

        // [commit 1a47a5368] Precondition, half two: the ATOMIC one. The tests above are
        // reads, and a read cannot hold a row still — `claim()` is atomic by
        // contract and this call was never part of that atom, which is the
        // race that commit describes. So the requirement is re-stated IN the
        // write: the row is transitioned only if it is STILL `in_flight` AND
        // [commit d9cf78eaa] still held by THIS claim — the (`claimed_by`, `claimed_at`)
        // credential round-tripped from the record `claim()` returned. A row
        // reaped by the visibility timeout and re-claimed between the read and
        // here matches nothing and is left entirely alone, whoever re-claimed
        // it — another node, or this node's own later claim.
        //
        // `attempts` is incremented HERE and only here, inside that condition,
        // so the counter can only move for a row that was genuinely claimed —
        // i.e. for a real dispatch attempt. Previously this write was
        // unconditional and by-id, so any caller could advance the retry
        // schedule of a row no dispatcher ever held.
        const attempts = (current.attempts ?? 0) + 1;
        await this.engine.update(
            this.objectName,
            {
                status,
                attempts,
                last_attempted_at: now,
                claimed_by: null,
                claimed_at: null,
                next_attempt_at: nextAttemptAt,
                error,
            },
            // Predicate write (`updateMany`), audited under that op. Declared a
            // global-sweep site — no request context exists on the tick that
            // reaches here. Warrant in `outbox-dispatcher-scope.ts`.
            {
                ...dispatcherAckCasOptions(id, 'in_flight', claimed.claimedBy, claimed.claimedAt),
                context: DISPATCHER_SYSTEM_CONTEXT,
            } as any,
        );

        // Did the conditional write land? `IDataEngine.update` declares its
        // return as `any`, so the row itself is the only contract-safe answer
        // — the same read-back `SqlHttpOutbox.redeliver` uses to report its own
        // compare-and-set miss. Without it a lost claim would write nothing and
        // still report success, which is the silent-success family this card
        // exists to close.
        //
        // The detector is the pair (status, attempts), not status alone: a
        // retry ack's post-state IS `pending`, the same status a refused row
        // already had, so only the recorded attempt tells the two apart.
        const after = (await this.engine.findOne(this.objectName, {
            where: { id },
            fields: ['status', 'attempts'],
        }, { context: DISPATCHER_SYSTEM_CONTEXT })) as { status?: DeliveryStatus; attempts?: number } | null;
        if (!after || after.status !== status || (after.attempts ?? 0) !== attempts) {
            throw new NotificationAckError(
                notificationAckLostClaimMessage(id, after?.status ?? 'unknown'),
                'DELIVERY_NOT_ELIGIBLE',
            );
        }
    }

    /**
     * The visibility-timeout reap: ONE predicate UPDATE returning every expired
     * `in_flight` claim to `pending`. No partition in the predicate — it spans
     * the whole table by construction.
     *
     * [#28383] Asked first, written only when there is something to reap. On a
     * kernel the predicate UPDATE is two statements — the engine reads the
     * matched rows for the per-row `afterUpdate` dispatch, then writes — and it
     * ran on every tick with nothing expired, which is nearly every tick. A
     * one-row id read now answers "anything expired?"; only a hit pays for the
     * UPDATE, whose predicate is unchanged, so it still moves every row expired
     * by then, not just the one the read saw. A row that expires between the
     * read and the next tick is the next tick's reap, which is the window the
     * once-per-tick reap already had (#17610).
     */
    private async reapExpired(now: number, claimTtlMs: number): Promise<void> {
        const expired = { status: 'in_flight', claimed_at: { $lt: now - claimTtlMs } };
        const any = await this.engine.find(
            this.objectName,
            { where: expired, fields: ['id'], limit: 1 },
            { context: DISPATCHER_SYSTEM_CONTEXT },
        );
        if (any.length === 0) return;
        await this.engine.update(
            this.objectName,
            { status: 'pending', claimed_by: null, claimed_at: null },
            // Environment-wide by design: recovers rows a crashed node abandoned,
            // for every organization. Warrant in `outbox-dispatcher-scope.ts`.
            {
                ...dispatcherSweepOptions(expired),
                context: DISPATCHER_SYSTEM_CONTEXT,
            },
        );
    }

    async list(filter?: { status?: DeliveryStatus; notificationId?: string }): Promise<NotificationDeliveryRecord[]> {
        const where: Record<string, unknown> = {};
        if (filter?.status) where.status = filter.status;
        if (filter?.notificationId) where.notification_id = filter.notificationId;
        const rows = (await this.engine.find(
            this.objectName,
            { where },
            { context: OUTBOX_SYSTEM_CONTEXT },
        )) as DeliveryRow[];
        return rows.map((r) => this.toRecord(r));
    }

    private toRecord(r: DeliveryRow): NotificationDeliveryRecord {
        let payload = r.payload ?? {};
        if (typeof payload === 'string') {
            try { payload = JSON.parse(payload); } catch { payload = {}; }
        }
        return {
            id: r.id,
            notificationId: r.notification_id,
            recipientId: r.recipient_id,
            channel: r.channel,
            topic: r.topic ?? undefined,
            payload: payload as NotificationDeliveryRecord['payload'],
            organizationId: r.organization_id ?? undefined,
            partitionKey: r.partition_key,
            status: r.status,
            attempts: r.attempts,
            claimedBy: r.claimed_by ?? undefined,
            claimedAt: r.claimed_at ?? undefined,
            nextAttemptAt: r.next_attempt_at ?? undefined,
            lastAttemptedAt: r.last_attempted_at ?? undefined,
            error: r.error ?? undefined,
            digestKey: r.digest_key ?? undefined,
            recordChangeChain: readRecordChangeChain(r.record_change_chain),
            createdAt: toEpochMs(r.created_at),
            updatedAt: toEpochMs(r.updated_at),
        };
    }
}
