// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { randomUUID } from 'node:crypto';
import { currentRecordChangeChain } from '@objectstack/core';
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
import {
    NotificationAckError,
    notificationAckLostClaimMessage,
    notificationAckNoCredentialMessage,
    notificationAckNotClaimedMessage,
} from './outbox.js';
import { hashPartition } from './backoff.js';

/**
 * In-memory {@link INotificationOutbox} — the test/minimal-stack backend.
 * Single-process, so `claim()` is trivially atomic (no DB round-trips). Same
 * semantics as {@link SqlNotificationOutbox} for dedup, reaping, and acks.
 */
export class MemoryNotificationOutbox implements INotificationOutbox {
    private readonly rows = new Map<string, NotificationDeliveryRecord>();

    constructor(
        private readonly partitionCount = 8,
        /** Injectable clock (ms) for deterministic tests. Defaults to Date.now. */
        private readonly clock: () => number = () => Date.now(),
    ) {}

    async enqueue(input: EnqueueDeliveryInput): Promise<string> {
        for (const r of this.rows.values()) {
            if (
                r.notificationId === input.notificationId &&
                r.recipientId === input.recipientId &&
                r.channel === input.channel
            ) {
                return r.id; // dedup
            }
        }
        const id = randomUUID();
        const now = this.clock();
        this.rows.set(id, {
            id,
            notificationId: input.notificationId,
            recipientId: input.recipientId,
            channel: input.channel,
            topic: input.topic,
            payload: input.payload ?? {},
            organizationId: input.organizationId,
            // Digest rows partition by their group key so a window's rows land in
            // one partition and a single node collapses them under its lock.
            partitionKey: hashPartition(input.digestKey ?? input.notificationId, this.partitionCount),
            status: 'pending',
            attempts: 0,
            // Deferred dispatch (quiet-hours / digest, P3): claim() skips pending
            // rows whose nextAttemptAt is still in the future.
            nextAttemptAt: input.notBefore,
            digestKey: input.digestKey,
            recordChangeChain: currentRecordChangeChain(),
            createdAt: now,
            updatedAt: now,
        });
        return id;
    }

    async reap(opts: ReapOptions): Promise<void> {
        this.reapExpired(opts.now ?? this.clock(), opts.claimTtlMs);
    }

    /** [#28383] Any `pending` row due by `now` — what claim() or claimDigest() would take. */
    async hasDueWork(opts: DueWorkOptions): Promise<boolean> {
        const now = opts.now ?? this.clock();
        for (const r of this.rows.values()) {
            if (r.status === 'pending' && (r.nextAttemptAt == null || r.nextAttemptAt <= now)) return true;
        }
        return false;
    }

    /** [#29919] Earliest future `nextAttemptAt` of a `pending` row, or claim expiry of an `in_flight` one. */
    async nextDueAt(opts: NextDueOptions): Promise<number | null> {
        const now = opts.now ?? this.clock();
        let due: number | null = null;
        for (const r of this.rows.values()) {
            let at: number | undefined;
            if (r.status === 'pending' && r.nextAttemptAt != null && r.nextAttemptAt > now) at = r.nextAttemptAt;
            // reapExpired takes a claim strictly older than the TTL.
            if (r.status === 'in_flight' && r.claimedAt != null) at = r.claimedAt + opts.claimTtlMs + 1;
            if (at !== undefined && (due === null || at < due)) due = at;
        }
        return due;
    }

    async claim(opts: ClaimOptions): Promise<ClaimedDeliveryRecord[]> {
        const now = opts.now ?? this.clock();
        // Reap stale in_flight — unless the caller already reaped this pass.
        if (!opts.skipReap) this.reapExpired(now, opts.claimTtlMs);
        const out: ClaimedDeliveryRecord[] = [];
        for (const r of this.rows.values()) {
            if (out.length >= opts.limit) break;
            if (r.status !== 'pending') continue;
            if (r.digestKey != null) continue; // batched rows drain via claimDigest
            if (opts.partition && r.partitionKey !== opts.partition.index) continue;
            if (r.nextAttemptAt != null && r.nextAttemptAt > now) continue;
            r.status = 'in_flight';
            r.claimedBy = opts.nodeId;
            r.claimedAt = now;
            r.updatedAt = now;
            // [commit d9cf78eaa] The copy handed out carries the claim credential the
            // two lines above just stamped — the record IS the credential.
            out.push({ ...r, claimedBy: opts.nodeId, claimedAt: now });
        }
        return out;
    }

    async claimDigest(opts: ClaimOptions): Promise<ClaimedDeliveryRecord[]> {
        const now = opts.now ?? this.clock();
        // Reap stale in_flight (same as claim).
        if (!opts.skipReap) this.reapExpired(now, opts.claimTtlMs);
        // Claim every DUE batched row in the partition — a window must be taken
        // whole, so `limit` does not truncate a group here.
        const out: ClaimedDeliveryRecord[] = [];
        for (const r of this.rows.values()) {
            if (r.status !== 'pending') continue;
            if (r.digestKey == null) continue;
            if (opts.partition && r.partitionKey !== opts.partition.index) continue;
            if (r.nextAttemptAt != null && r.nextAttemptAt > now) continue;
            r.status = 'in_flight';
            r.claimedBy = opts.nodeId;
            r.claimedAt = now;
            r.updatedAt = now;
            out.push({ ...r, claimedBy: opts.nodeId, claimedAt: now });
        }
        return out;
    }

    async ack(claimed: ClaimedDeliveryRecord, result: AckResult): Promise<void> {
        const id = claimed.id;
        // [commit d9cf78eaa] The runtime half of the ClaimedDeliveryRecord contract, for
        // JS callers and casts: a record with no claim credential was not
        // handed out by claim()/claimDigest() and is refused before any read.
        if (typeof claimed.claimedBy !== 'string' || typeof claimed.claimedAt !== 'number') {
            throw new NotificationAckError(notificationAckNoCredentialMessage(id), 'DELIVERY_NOT_ELIGIBLE');
        }
        const r = this.rows.get(id);
        // An id matching no row is not a contract violation: there is no state
        // to corrupt and no claim to lose. Unchanged, and declared on the
        // interface so the two backends agree about it.
        if (!r) return;
        // [commit 1a47a5368] The status precondition. `ack` completes a delivery this
        // caller CLAIMED; an unclaimed `pending` row (the ack-as-cancel trap)
        // or an already-terminal one is refused, and nothing below runs — so a
        // refused ack leaves status, attempts and error exactly as they were.
        // Single-threaded, so this test and the mutation are already one atomic
        // step; `SqlNotificationOutbox` spells the same guard as a conditional
        // UPDATE because it is not.
        if (r.status !== 'in_flight') {
            throw new NotificationAckError(
                notificationAckNotClaimedMessage(id, r.status),
                'DELIVERY_NOT_ELIGIBLE',
            );
        }
        // [commit d9cf78eaa] Ownership: the row is claimed, but not by the claim this
        // record came from — it was reaped and re-claimed while the send ran
        // (possibly by this same store handing it to this same node again: the
        // credential is the PAIR, so a later claim's `claimedAt` refuses the
        // earlier claim's ack). Refused with nothing written, so the live
        // attempt it would have overwritten stays intact.
        if (r.claimedBy !== claimed.claimedBy || r.claimedAt !== claimed.claimedAt) {
            throw new NotificationAckError(
                notificationAckLostClaimMessage(id, r.status),
                'DELIVERY_NOT_ELIGIBLE',
            );
        }
        const now = this.clock();
        // Reached only for a genuinely claimed row, so this counts a real
        // dispatch attempt and nothing else (commit 1a47a5368).
        r.attempts += 1;
        r.lastAttemptedAt = now;
        r.claimedBy = undefined;
        r.claimedAt = undefined;
        r.updatedAt = now;
        if (result.success) {
            r.status = 'success';
            r.nextAttemptAt = undefined;
            r.error = undefined;
        } else if (result.suppressed) {
            r.status = 'suppressed';
            r.error = result.error;
        } else if (result.dead) {
            r.status = 'dead';
            r.error = result.error;
        } else {
            r.status = 'pending';
            r.nextAttemptAt = result.nextAttemptAt;
            r.error = result.error;
        }
    }

    /** Visibility-timeout recovery: every expired `in_flight` claim reverts to `pending`. */
    private reapExpired(now: number, claimTtlMs: number): void {
        for (const r of this.rows.values()) {
            if (r.status === 'in_flight' && (r.claimedAt ?? 0) < now - claimTtlMs) {
                r.status = 'pending';
                r.claimedBy = undefined;
                r.claimedAt = undefined;
                r.updatedAt = now;
            }
        }
    }

    async list(filter?: { status?: DeliveryStatus; notificationId?: string }): Promise<NotificationDeliveryRecord[]> {
        let rows = [...this.rows.values()];
        if (filter?.status) rows = rows.filter((r) => r.status === filter.status);
        if (filter?.notificationId) rows = rows.filter((r) => r.notificationId === filter.notificationId);
        return rows.map((r) => ({ ...r }));
    }
}
