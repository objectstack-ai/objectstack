// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { randomUUID } from 'node:crypto';
import { currentRecordChangeChain } from '@objectstack/core';
import { hashPartition } from './backoff.js';
import { assertBodylessPayloadAdmitted, deliveryBody, signBody } from './http-sender.js';
import {
    HttpAckError,
    HttpRedeliverError,
    assertEnqueueDeliverable,
    assertHttpClaimCredential,
    assertRedeliverAllowed,
    httpAckLostClaimMessage,
    httpAckNotClaimedMessage,
    type EnqueueHttpInput,
    type HttpAckResult,
    type HttpClaimCredential,
    type HttpClaimOptions,
    type HttpDelivery,
    type HttpDeliveryStatus,
    type HttpReapOptions,
    type HttpDueWorkOptions,
    type HttpNextDueOptions,
    type IHttpOutbox,
    type RedeliverOptions,
    type UndeliverableHttpInput,
} from './http-outbox.js';

/**
 * In-memory {@link IHttpOutbox} for tests and single-process development.
 * Mirrors `MemoryWebhookOutbox`: atomic-claim semantics come for free from the
 * single-threaded event loop operating on one `Map`. Two instances do NOT share
 * state — pass the same instance to both dispatchers to simulate one DB.
 *
 * Signs at enqueue and drops the secret exactly like {@link SqlHttpOutbox}
 * (#7722) — the rows a test inspects here have the same shape as the ones the
 * SQL outbox persists, so a test cannot pass on a row that production wouldn't
 * write.
 */
export class MemoryHttpOutbox implements IHttpOutbox {
    private readonly rows = new Map<string, HttpDelivery>();
    /** Dedup index keyed by `${source}::${dedupKey}` -> row id. */
    private readonly dedup = new Map<string, string>();

    async enqueue(input: EnqueueHttpInput): Promise<string> {
        assertEnqueueDeliverable(input);
        assertBodylessPayloadAdmitted(input);
        return this.insert(input, {
            signature: input.signingSecret
                ? signBody(deliveryBody(input.payload, input.method), input.signingSecret)
                : undefined,
            status: 'pending',
            error: undefined,
        });
    }

    /**
     * [#8069] Park a delivery that can never be sent — same row shape the SQL
     * outbox writes, so a test that inspects a parked row here is looking at
     * what production persists.
     */
    async recordUndeliverable(input: UndeliverableHttpInput): Promise<string> {
        return this.insert(input, { signature: undefined, status: 'dead', error: input.reason });
    }

    private insert(
        input: Omit<EnqueueHttpInput, 'signingSecret' | 'undeliverableReason'>,
        terminal: { signature: string | undefined; status: HttpDeliveryStatus; error?: string },
    ): string {
        const dedupKey = `${input.source}::${input.dedupKey}`;
        const existing = this.dedup.get(dedupKey);
        if (existing) return existing;

        const id = randomUUID();
        const now = Date.now();
        const row: HttpDelivery = {
            id,
            source: input.source,
            refId: input.refId,
            dedupKey: input.dedupKey,
            label: input.label,
            url: input.url,
            method: input.method ?? 'POST',
            headers: input.headers,
            signature: terminal.signature,
            timeoutMs: input.timeoutMs,
            payload: input.payload,
            // [#13546] Same stamp as `SqlHttpOutbox.insert`, so a test that
            // inspects a row here sees what production persists — and so
            // `redeliver()` below has a tenant to scope by.
            organizationId: input.organizationId,
            status: terminal.status,
            attempts: 0,
            error: terminal.error,
            recordChangeChain: currentRecordChangeChain(),
            createdAt: now,
            updatedAt: now,
        };
        this.rows.set(id, row);
        this.dedup.set(dedupKey, id);
        return id;
    }

    async reap(opts: HttpReapOptions): Promise<void> {
        this.reapExpired(opts.now ?? Date.now(), opts.claimTtlMs);
    }

    /** [#28383] Any `pending` row due by `now` — what claim() would take. */
    async hasDueWork(opts: HttpDueWorkOptions): Promise<boolean> {
        const now = opts.now ?? Date.now();
        for (const row of this.rows.values()) {
            if (row.status === 'pending' && (row.nextRetryAt === undefined || row.nextRetryAt <= now)) return true;
        }
        return false;
    }

    /** [#29919] Earliest future `nextRetryAt` of a `pending` row, or claim expiry of an `in_flight` one. */
    async nextDueAt(opts: HttpNextDueOptions): Promise<number | null> {
        const now = opts.now ?? Date.now();
        let due: number | null = null;
        for (const row of this.rows.values()) {
            let at: number | undefined;
            if (row.status === 'pending' && row.nextRetryAt !== undefined && row.nextRetryAt > now) at = row.nextRetryAt;
            // reapExpired takes a claim strictly older than the TTL.
            if (row.status === 'in_flight' && row.claimedAt !== undefined) at = row.claimedAt + opts.claimTtlMs + 1;
            if (at !== undefined && (due === null || at < due)) due = at;
        }
        return due;
    }

    async claim(opts: HttpClaimOptions): Promise<HttpDelivery[]> {
        const now = opts.now ?? Date.now();
        const claimed: HttpDelivery[] = [];

        // Reap stale in_flight — unless the caller already reaped this pass (#17623).
        if (!opts.skipReap) this.reapExpired(now, opts.claimTtlMs);

        for (const row of this.rows.values()) {
            if (claimed.length >= opts.limit) break;
            if (row.status !== 'pending') continue;
            if (row.nextRetryAt !== undefined && row.nextRetryAt > now) continue;
            if (opts.partition) {
                const p = hashPartition(row.refId, opts.partition.count);
                if (p !== opts.partition.index) continue;
            }
            row.status = 'in_flight';
            row.claimedBy = opts.nodeId;
            row.claimedAt = now;
            row.updatedAt = now;
            claimed.push({ ...row });
        }
        return claimed;
    }

    /** Visibility-timeout recovery: every expired `in_flight` claim reverts to `pending`. */
    private reapExpired(now: number, claimTtlMs: number): void {
        for (const row of this.rows.values()) {
            if (
                row.status === 'in_flight' &&
                row.claimedAt !== undefined &&
                now - row.claimedAt > claimTtlMs
            ) {
                row.status = 'pending';
                row.claimedBy = undefined;
                row.claimedAt = undefined;
                row.updatedAt = now;
            }
        }
    }

    /**
     * Record one attempt's outcome — see {@link IHttpOutbox.ack}.
     *
     * [#17634] Handed `claimed`, the row must still be held by that claim —
     * `in_flight`, under the same (`claimedBy`, `claimedAt`) pair — or the ack
     * is refused with {@link HttpAckError} and nothing is written, so a late ack
     * from a reaped claim cannot land on the live re-claim. Single-threaded, so
     * each test and the mutation below are one atomic step; `SqlHttpOutbox`
     * spells the same guard as a conditional UPDATE because it is not. Without
     * `claimed` — the deprecated arity — this is the by-id write it always was.
     */
    async ack(id: string, result: HttpAckResult, claimed?: HttpClaimCredential): Promise<void> {
        if (claimed !== undefined) assertHttpClaimCredential(id, claimed);
        const row = this.rows.get(id);
        if (!row) return;
        if (claimed !== undefined) {
            if (row.status !== 'in_flight') {
                throw new HttpAckError(httpAckNotClaimedMessage(id, row.status), 'DELIVERY_NOT_ELIGIBLE');
            }
            if (row.claimedBy !== claimed.claimedBy || row.claimedAt !== claimed.claimedAt) {
                throw new HttpAckError(httpAckLostClaimMessage(id, row.status), 'DELIVERY_NOT_ELIGIBLE');
            }
        }
        const now = Date.now();
        row.attempts += 1;
        row.lastAttemptedAt = now;
        row.updatedAt = now;
        row.claimedBy = undefined;
        row.claimedAt = undefined;
        row.responseCode = result.httpStatus;
        row.responseBody = result.responseBody;

        let status: HttpDeliveryStatus;
        if (result.success) {
            status = 'success';
            row.nextRetryAt = undefined;
            row.error = undefined;
        } else if (result.dead) {
            status = 'dead';
            row.error = result.error;
            row.nextRetryAt = undefined;
        } else {
            status = 'pending';
            row.error = result.error;
            row.nextRetryAt = result.nextRetryAt;
        }
        row.status = status;
    }

    async list(filter?: { status?: HttpDeliveryStatus; source?: string }): Promise<HttpDelivery[]> {
        let all = Array.from(this.rows.values()).map((r) => ({ ...r }));
        if (filter?.status) all = all.filter((r) => r.status === filter.status);
        if (filter?.source) all = all.filter((r) => r.source === filter.source);
        return all;
    }

    /**
     * [#10740] `options.tenantId` IS applied here since #13546. The [#10740]
     * text this replaces disclaimed the predicate because the rows carried no
     * tenant at all ("a future memory implementation that DOES store a tenant
     * owes the predicate here") — and `insert()` now stamps
     * {@link HttpDelivery.organizationId}, so the debt is due.
     *
     * The predicate mirrors the SQL driver's tenant term
     * `organization_id = :tenantId` (ADR-0131 D8 — no layer has a NULL arm):
     *  - a row in ANOTHER organization is INVISIBLE (`RESOURCE_NOT_FOUND`),
     *    never forbidden — the same non-oracle refusal the contract rules;
     *  - a row with NO organization is invisible to every tenant-scoped
     *    caller too: NULL is not an owner (ADR-0131 D1), so no tenant's
     *    redeliver reaches it — exactly as `SqlHttpOutbox` answers;
     *  - a caller with NO tenant (`tenantId: undefined`) stays unscoped,
     *    which is the honest degraded shape {@link RedeliverOptions} rules
     *    for genuinely tenant-less deployments.
     */
    async redeliver(id: string, options: RedeliverOptions): Promise<HttpDelivery> {
        const row = this.rows.get(id);
        if (
            !row ||
            (options.tenantId !== undefined && row.organizationId !== options.tenantId)
        ) {
            throw new HttpRedeliverError(`Delivery row '${id}' not found`, 'RESOURCE_NOT_FOUND');
        }
        // [#8069] Refuse BEFORE any mutation — a refused redelivery must leave
        // the row byte-identical, including its `dead` status and its reason.
        await assertRedeliverAllowed({ ...row }, options.guard);
        // [#11009] The compare-and-set half of the check-then-act, mirroring
        // `SqlHttpOutbox.redeliver`'s predicate-path write: the guard above is
        // awaited, so a dispatcher tick can claim this row `in_flight` between
        // the read and this mutation. A row no longer terminal is NOT reset —
        // the same refusal (and the same code) the SQL store reports when its
        // predicate write matches zero rows. Without this, the two
        // implementations of one `IHttpOutbox.redeliver` contract would
        // disagree on exactly the race the contract exists to close.
        if (row.status !== 'success' && row.status !== 'failed' && row.status !== 'dead') {
            throw new HttpRedeliverError(
                `Delivery row '${id}' state changed during redeliver`,
                'DELIVERY_NOT_ELIGIBLE',
            );
        }
        const now = Date.now();
        row.status = 'pending';
        row.attempts = 0;
        row.claimedBy = undefined;
        row.claimedAt = undefined;
        row.nextRetryAt = undefined;
        row.error = undefined;
        row.responseCode = undefined;
        row.responseBody = undefined;
        row.recordChangeChain = currentRecordChangeChain();
        row.updatedAt = now;
        return { ...row };
    }
}
