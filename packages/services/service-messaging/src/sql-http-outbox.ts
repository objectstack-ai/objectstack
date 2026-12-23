// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { randomUUID } from 'node:crypto';
import { currentRecordChangeChain, readRecordChangeChain, type RecordChangeChain } from '@objectstack/core';
import type { IDataEngine } from '@objectstack/spec/contracts';
import type { EngineUpdateOptions } from '@objectstack/spec/data';
import { hashPartition } from './backoff.js';
import { toEpochMs } from './audit-timestamp.js';
import { claimPerRecordChangeChain, type ChainedCandidate } from './delivery-record-change-chain.js';
import {
    DISPATCHER_SYSTEM_CONTEXT,
    OUTBOX_SYSTEM_CONTEXT,
    REDELIVER_SYSTEM_CONTEXT,
    dispatcherAckCasOptions,
    dispatcherAckOptions,
    dispatcherSweepOptions,
} from './outbox-dispatcher-scope.js';
import { assertBodylessPayloadAdmitted, deliveryBody, signBody } from './http-sender.js';
import {
    HttpAckError,
    HttpRedeliverError,
    assertEnqueueDeliverable,
    assertHttpClaimCredential,
    assertRedeliverAllowed,
    httpAckLostClaimMessage,
    httpAckNotClaimedMessage,
    httpDeliveryEventOf,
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
import { earliestDueAt } from './next-due.js';
import { SYS_HTTP_DELIVERY } from './objects/http-delivery.object.js';

export interface SqlHttpOutboxOptions {
    /**
     * Total partition count — MUST match the dispatcher's `partitionCount`.
     * Used at enqueue time to precompute `partition_key`.
     */
    partitionCount: number;
    /** Object name to read/write. Defaults to `sys_http_delivery`. */
    objectName?: string;
}

/**
 * [#8118] Engines that expose the privileged internal-field dereference
 * (ObjectQL — the sibling of the `resolveSecretField` probe in
 * `plugin-webhooks/webhook-headers.ts`). Structural on purpose: this package
 * depends only on the `IDataEngine` contract, and a minimal fake engine that
 * implements neither method is an engine whose `find` does not redact either.
 */
type InternalFieldResolvingEngine = IDataEngine & {
    resolveInternalField?(
        object: string,
        recordIds: readonly string[],
        field: string,
    ): Promise<Map<string, unknown>>;
    getSchema?(objectName: string): unknown;
};

interface DeliveryRow {
    id: string;
    source: string;
    ref_id: string;
    /** [#40712] The producer's `webhookId` (plugin-webhooks' `sys_webhook` lookup extension), written at insert when set; never read back. */
    webhook_id?: string | null;
    dedup_key: string;
    label?: string | null;
    /** [#39526] {@link httpDeliveryEventOf} of `label`, written at insert; never read back. */
    event?: string | null;
    url: string;
    method?: string | null;
    headers_json?: string | null;
    signature?: string | null;
    timeout_ms?: number | null;
    payload_json: string;
    /**
     * [#13546] Kernel-provisioned tenant column — the predicate of the
     * cross-organization wall on `redeliver()` (#10740). NULL = a row of no
     * organization, which no tenant-scoped read reaches (ADR-0131 D8 retired
     * the driver's NULL arm).
     */
    organization_id?: string | null;
    partition_key: number;
    status: HttpDeliveryStatus;
    attempts: number;
    claimed_by?: string | null;
    claimed_at?: number | null;
    next_retry_at?: number | null;
    last_attempted_at?: number | null;
    response_code?: number | null;
    response_body?: string | null;
    error?: string | null;
    /** The chain the row was enqueued or redelivered in; a json column, so an object or its text per driver. */
    record_change_chain?: RecordChangeChain | string | null;
    // Builtin audit columns (native TIMESTAMP on Postgres/MySQL): WRITTEN as
    // `Date`s. Read-back form is dialect-dependent; `toRecord` normalises via
    // `toEpochMs`.
    created_at: number | string | Date;
    updated_at: number | string | Date;
}

/**
 * Durable {@link IHttpOutbox} backed by ObjectQL — the production storage impl
 * for the generic outbound-HTTP outbox (ADR-0018 M3). Works against any
 * registered driver through the driver-agnostic `IDataEngine` API.
 *
 * Mirrors `SqlWebhookOutbox` exactly (cluster-lock + atomic
 * `UPDATE WHERE status='pending'` for the exactly-once claim; precomputed
 * `partition_key`; SELECT-then-INSERT dedup converging on the unique index).
 * Dedup uniqueness is `(source, dedup_key)`; partition affinity is on `ref_id`.
 *
 * **No UPDATE here writes `updated_at`** (#4765) — same rule, same reason as
 * {@link SqlNotificationOutbox}: the platform's `sys_stamp_audit_update` hook
 * owns that column, a caller-supplied value is stripped as `readonly` (#2948)
 * with a WARN per call, and the visibility-timeout reap was an unconditional
 * UPDATE that ran on every dispatcher tick (`reap()`, or `claim()` unless told
 * `skipReap`; #28383 now reads first) — so writing it turned an idle dev server into a console firehose
 * while changing nothing about the stored row.
 */
export class SqlHttpOutbox implements IHttpOutbox {
    private readonly objectName: string;
    private readonly partitionCount: number;

    constructor(
        private readonly engine: IDataEngine,
        opts: SqlHttpOutboxOptions,
    ) {
        if (opts.partitionCount <= 0) {
            throw new Error('SqlHttpOutbox: partitionCount must be > 0');
        }
        this.objectName = opts.objectName ?? SYS_HTTP_DELIVERY;
        this.partitionCount = opts.partitionCount;
    }

    async enqueue(input: EnqueueHttpInput): Promise<string> {
        assertEnqueueDeliverable(input);
        assertBodylessPayloadAdmitted(input);
        return this.insert(input, {
            // Sign here, store only the signature (#7722). The body is decided
            // at enqueue and replayed byte-for-byte by every retry, so one HMAC
            // covers every attempt and the secret has no reason to be persisted.
            // The method decides the bytes: a GET or HEAD sends none, so signs ''.
            signature: input.signingSecret
                ? signBody(deliveryBody(input.payload, input.method), input.signingSecret)
                : undefined,
            status: 'pending',
            error: undefined,
        });
    }

    /**
     * [#8069] Park a delivery that can never be sent.
     *
     * Written terminal on arrival — `status: 'dead'`, `attempts: 0`, the cause
     * in the existing `error` column, and **no signature**, because the secret
     * that would have produced one is precisely what could not be resolved.
     * The dispatcher's claim query filters `status = 'pending'`, so a parked row
     * is never picked up; `redeliver()` refuses it (see
     * `assertHttpRedeliverable`), so no operator can conjure a first delivery
     * out of it either.
     *
     * Reuses the same INSERT + `(source, dedup_key)` dedup convergence as
     * `enqueue()`: one discarded event yields at most one record, and a webhook
     * that re-arms cannot double-write a record for an event it already parked.
     */
    async recordUndeliverable(input: UndeliverableHttpInput): Promise<string> {
        return this.insert(input, { signature: undefined, status: 'dead', error: input.reason });
    }

    private async insert(
        input: Omit<EnqueueHttpInput, 'signingSecret' | 'undeliverableReason'>,
        terminal: { signature: string | undefined; status: HttpDeliveryStatus; error?: string },
    ): Promise<string> {
        // The explicit system opt-in on every call of the producer side — see
        // OUTBOX_SYSTEM_CONTEXT.
        const existing = await this.engine.findOne(this.objectName, {
            where: { source: input.source, dedup_key: input.dedupKey },
            fields: ['id'],
        }, { context: OUTBOX_SYSTEM_CONTEXT });
        if (existing?.id) return existing.id as string;

        const id = randomUUID();
        // `Date`, not epoch-ms: `created_at` / `updated_at` are native TIMESTAMP
        // columns and a real timestamp column rejects a bare number on Postgres.
        const now = new Date();
        const row: DeliveryRow = {
            id,
            source: input.source,
            ref_id: input.refId,
            // [#40712] The webhook's lookup, as the producer passed it; a flow
            // call and a declared webhook name none. The column is
            // plugin-webhooks' extension of this object, so it is written only
            // where the registered schema carries it: a delivery recorded
            // without its link beats one refused for an unknown field.
            ...(input.webhookId && this.carriesWebhookLink() ? { webhook_id: input.webhookId } : {}),
            dedup_key: input.dedupKey,
            label: input.label,
            // [#39526] The label's data event, as the select Setup translates;
            // null for anything else (`httpDeliveryEventOf`). Display only:
            // nothing reads it back, and the label stays the wire value.
            event: httpDeliveryEventOf(input.label),
            url: input.url,
            method: input.method ?? 'POST',
            headers_json: input.headers ? JSON.stringify(input.headers) : undefined,
            signature: terminal.signature,
            timeout_ms: input.timeoutMs,
            payload_json: JSON.stringify(input.payload ?? null),
            // [#13546] Stamp the producer's organization on the row — the same
            // line `SqlOutbox.enqueue` writes. There is no execution context on
            // this path (both producers run off the write path), so the row
            // value is the ONE seam that can scope this row; without it every
            // row lands organization-less, which no tenant-scoped redeliver()
            // reaches (ADR-0131 D8 — the driver has no NULL arm). The
            // explicit `?? null` normalizes "producer has no organization"
            // to NULL exactly once, here.
            organization_id: input.organizationId ?? null,
            partition_key: hashPartition(input.refId, this.partitionCount),
            status: terminal.status,
            attempts: 0,
            error: terminal.error,
            record_change_chain: currentRecordChangeChain() ?? null,
            created_at: now,
            updated_at: now,
        };
        try {
            await this.engine.insert(this.objectName, row, { context: OUTBOX_SYSTEM_CONTEXT });
            return id;
        } catch (err) {
            const winner = await this.engine.findOne(this.objectName, {
                where: { source: input.source, dedup_key: input.dedupKey },
                fields: ['id'],
            }, { context: OUTBOX_SYSTEM_CONTEXT });
            if (winner?.id) return winner.id as string;
            throw err;
        }
    }

    async reap(opts: HttpReapOptions): Promise<void> {
        await this.reapExpired(opts.now ?? Date.now(), opts.claimTtlMs);
    }

    /**
     * [#28383] One read across every partition: is any `pending` row due? The
     * predicate is {@link claim}'s with its partition term dropped, so it
     * answers `true` exactly when at least one of the `partitionCount` probes
     * an idle tick used to issue would have found a row.
     */
    async hasDueWork(opts: HttpDueWorkOptions): Promise<boolean> {
        const now = opts.now ?? Date.now();
        const due = await this.engine.find(this.objectName, {
            where: {
                status: 'pending',
                $or: [{ next_retry_at: null }, { next_retry_at: { $lte: now } }],
            },
            fields: ['id'],
            limit: 1,
        }, { context: DISPATCHER_SYSTEM_CONTEXT });
        return due.length > 0;
    }

    /**
     * [#29919] Two reads, asked only after a tick that found nothing: the
     * earliest future `next_retry_at` of a `pending` row in any partition, and
     * the oldest `in_flight` claim, on the reaper's `status, claimed_at` index.
     * The first sorts the deferred `pending` rows; there are none on an idle
     * outbox.
     */
    async nextDueAt(opts: HttpNextDueOptions): Promise<number | null> {
        const now = opts.now ?? Date.now();
        const deferred = await this.engine.find(this.objectName, {
            where: { status: 'pending', next_retry_at: { $gt: now } },
            fields: ['next_retry_at'],
            orderBy: [{ field: 'next_retry_at', order: 'asc' }],
            limit: 1,
        }, { context: DISPATCHER_SYSTEM_CONTEXT });
        const claimed = await this.engine.find(this.objectName, {
            where: { status: 'in_flight' },
            fields: ['claimed_at'],
            orderBy: [{ field: 'claimed_at', order: 'asc' }],
            limit: 1,
        }, { context: DISPATCHER_SYSTEM_CONTEXT });
        return earliestDueAt(deferred[0]?.next_retry_at, claimed[0]?.claimed_at, opts.claimTtlMs);
    }

    async claim(opts: HttpClaimOptions): Promise<HttpDelivery[]> {
        const now = opts.now ?? Date.now();

        // 1. Reap stale in_flight rows — visibility-timeout recovery — unless the
        //    caller already ran `reap()` for this pass (#17623).
        if (!opts.skipReap) await this.reapExpired(now, opts.claimTtlMs);

        // 2. Pick candidate ids.
        const partitionFilter = opts.partition ? { partition_key: opts.partition.index } : {};
        const candidates = await this.engine.find(this.objectName, {
            where: {
                status: 'pending',
                ...partitionFilter,
                $or: [{ next_retry_at: null }, { next_retry_at: { $lte: now } }],
            },
            fields: ['id', 'record_change_chain'],
            limit: opts.limit,
        }, { context: DISPATCHER_SYSTEM_CONTEXT });
        if (candidates.length === 0) return [];

        const ids = (candidates as Array<{ id: string }>).map((c) => c.id);

        // 3. Atomic claim. WHERE status='pending' rejects rows another worker took.
        await claimPerRecordChangeChain(candidates as ChainedCandidate[], (chained) => this.engine.update(
            this.objectName,
            { status: 'in_flight', claimed_by: opts.nodeId, claimed_at: now },
            // Environment-wide by design: the dispatcher drains every
            // organization's queue. Warrant in `outbox-dispatcher-scope.ts`.
            { ...dispatcherSweepOptions({ id: { $in: chained }, status: 'pending' }), context: DISPATCHER_SYSTEM_CONTEXT },
        ));

        // 4. Read back the rows we actually own. `claimed_at` is deliberately
        //    not in this WHERE — the same reading as
        //    `SqlNotificationOutbox.readBackClaimed`: an equality between the
        //    column and the client's `now` holds only when the store coerces the
        //    comparand to the column's own type. Every candidate was `pending`
        //    at step 2, and a node runs one claim at a time, so a candidate now
        //    `in_flight` under `nodeId` was taken by the UPDATE above.
        const claimed = (await this.engine.find(this.objectName, {
            where: { id: { $in: ids }, claimed_by: opts.nodeId, status: 'in_flight' },
        }, { context: DISPATCHER_SYSTEM_CONTEXT })) as DeliveryRow[];

        // 5. [#8118] Recover the redacted header column for the rows this
        // claim now owns — the one read that must see the authored map.
        const headerColumns = await this.readClaimedHeaderColumns(claimed.map((r) => r.id));

        // [#17634] The credential `ack()` takes back: the holder the WHERE just
        // proved, and the claim instant AS THE STORE HOLDS IT — the `claimed_at`
        // read back from the row, never the `now` this process wrote. A numeric
        // column need not round-trip epoch-ms exactly (a Postgres `real` column
        // left by the old `number` mapping stores a float32 rounding of it), and
        // a credential holding `now` would then never equal the stored value:
        // every ack refused, the row re-sent after each reap. The read-back value
        // equals every later read of the cell and binds back to the same stored
        // value in the ack's compare-and-set. `claimed_at` is non-null on an
        // `in_flight` row: every write that sets `in_flight` sets it.
        return claimed.map((r) => ({
            ...this.toDelivery(r, headerColumns),
            claimedBy: opts.nodeId,
            claimedAt: r.claimed_at as number,
        }));
    }

    /**
     * The visibility-timeout reap: ONE predicate UPDATE returning every expired
     * `in_flight` claim to `pending`. No partition in the predicate — it spans
     * the whole table by construction.
     */
    private async reapExpired(now: number, claimTtlMs: number): Promise<void> {
        // [#28383] Asked first, written only when there is something to reap —
        // the reasoning is `SqlNotificationOutbox.reapExpired`'s, verbatim.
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

    /**
     * [#40712] Does the registered `sys_http_delivery` carry `webhook_id`?
     * plugin-webhooks contributes it as an object extension (`sys_webhook`
     * exists only where that plugin is loaded), so it is asked of the live
     * schema at each insert, never assumed. An engine that cannot answer
     * (a minimal fake with no `getSchema`) is written as before.
     */
    private carriesWebhookLink(): boolean {
        const engine = this.engine as InternalFieldResolvingEngine;
        if (typeof engine.getSchema !== 'function') return true;
        const schema = engine.getSchema(this.objectName) as { fields?: Record<string, unknown> } | undefined;
        return schema?.fields?.webhook_id !== undefined;
    }

    /**
     * [#8118] Recover `headers_json` for a batch of just-claimed rows.
     *
     * `sys_http_delivery.headers_json` is declared `internal: true`, so the
     * generic read path — including the step-4 read-back above — hands rows
     * back WITHOUT it, for every caller, with no system carve-out (#7728's
     * explicit design). The dispatcher is the one reader that must see the
     * authored map verbatim: a delivery that goes out MISSING a header is not
     * self-announcing — against an endpoint that does not require it (a
     * routing `X-Tenant-Id`, an `X-Environment: staging`) the delivery
     * SUCCEEDS while silently deviating from the authored configuration, and
     * nothing records that it went out incomplete. So the claim path reads the
     * column back through the engine's purpose-built privileged accessor
     * (`resolveInternalField` — the remedy #7728 itself names), one driver
     * read per claim batch, never per row.
     *
     * Returns `undefined` — "use the row's own value" — when nothing redacts:
     *  - an object whose `headers_json` is not flagged `internal` has nothing
     *    withheld (a custom `objectName` override without the marking), and
     *  - an engine that exposes no schema at all is a minimal fake whose
     *    `find` does not omit the column either.
     *
     * The one combination this must NOT survive silently is "the column is
     * flagged, rows were claimed, and the engine cannot dereference": headers
     * are stored but unrecoverable, and delivering without them is the exact
     * fail-closed violation above. That combination THROWS — the same
     * discipline as `resolveWebhookHeaders` in plugin-webhooks (drop the
     * delivery attempt loudly, never deliver incomplete) — and the claimed
     * rows revert to `pending` via the claim TTL instead of going out bare.
     */
    private async readClaimedHeaderColumns(ids: string[]): Promise<Map<string, unknown> | undefined> {
        if (ids.length === 0) return undefined;
        const engine = this.engine as InternalFieldResolvingEngine;
        const schema = typeof engine.getSchema === 'function'
            ? (engine.getSchema(this.objectName) as
                | { fields?: Record<string, { internal?: unknown }> }
                | undefined)
            : undefined;
        // Strict `=== true`, matching the engine's own collector — a truthy-
        // but-not-true value does not enrol a field in the redaction either.
        if (schema?.fields?.headers_json?.internal !== true) return undefined;
        if (typeof engine.resolveInternalField !== 'function') {
            throw new Error(
                `SqlHttpOutbox.claim: ${this.objectName}.headers_json is declared \`internal: true\`, `
                    + 'but this data engine does not implement resolveInternalField() — stored headers '
                    + 'cannot be recovered, and a delivery must not go out missing the headers it was '
                    + 'authored with. The claimed rows revert to pending via the claim TTL.',
            );
        }
        return engine.resolveInternalField(this.objectName, ids, 'headers_json');
    }

    /**
     * Record one attempt's outcome — see {@link IHttpOutbox.ack}.
     *
     * [#17634] Handed `claimed` — as `HttpDispatcher` always hands it — this is
     * the compare-and-set `SqlNotificationOutbox.ack` performs (commits 1a47a5368, d9cf78eaa):
     * two deterministic refusals read before any write, the same two tests
     * re-stated IN a conditional UPDATE (the half that holds under the race),
     * and a read-back that reports a write which matched nothing instead of a
     * silent success. Without `claimed` — the deprecated arity — it is the by-id
     * write it always was ({@link ackById}).
     */
    async ack(id: string, result: HttpAckResult, claimed?: HttpClaimCredential): Promise<void> {
        if (claimed === undefined) return this.ackById(id, result);
        // The runtime half of the credential contract, for JS callers and
        // casts: refused before any IO.
        assertHttpClaimCredential(id, claimed);
        // Every call of the ack carries the dispatcher's opt-in — see
        // DISPATCHER_SYSTEM_CONTEXT.
        const current = (await this.engine.findOne(this.objectName, {
            where: { id },
            fields: ['status', 'attempts', 'claimed_by', 'claimed_at'],
        }, { context: DISPATCHER_SYSTEM_CONTEXT })) as Pick<DeliveryRow, 'status' | 'attempts' | 'claimed_by' | 'claimed_at'> | null;
        // An id matching no row: no state to corrupt, no claim to lose.
        if (!current) return;
        // Not claimed at all — reaped back to the queue, already terminal, or
        // never claimed. Refused BEFORE any write: the row is left byte-identical.
        if (current.status !== 'in_flight') {
            throw new HttpAckError(httpAckNotClaimedMessage(id, current.status ?? 'unknown'), 'DELIVERY_NOT_ELIGIBLE');
        }
        // Ownership, read half: claimed, but not by the claim being completed —
        // reaped and re-claimed while the send ran. `status = 'in_flight'` alone
        // matches the re-claiming node's live attempt, which is exactly the
        // overwrite #17634 measured. The SAME test is re-stated in the write
        // below, which is the half that actually holds under the race. Both
        // sides of the `claimed_at` test are reads of the same cell —
        // `claimedAt` is what `claim()` read back — so it is exact on any
        // numeric column, a lossy `real` one included.
        if (current.claimed_by !== claimed.claimedBy || current.claimed_at !== claimed.claimedAt) {
            throw new HttpAckError(httpAckLostClaimMessage(id, current.status), 'DELIVERY_NOT_ELIGIBLE');
        }

        // Ownership, write half: the row transitions only if it is STILL
        // `in_flight` AND still held by THIS claim. A row reaped and re-claimed
        // between the read above and here matches nothing and is left alone,
        // whoever re-claimed it. `attempts` moves only inside that condition, so
        // it counts real dispatch attempts and nothing else.
        const attempts = (current.attempts ?? 0) + 1;
        const patch = attemptPatch(result, attempts);
        await this.engine.update(
            this.objectName,
            patch,
            // Predicate write (`updateMany`): on the by-id path every predicate
            // but the id is silently discarded (#11009). Declared a global-sweep
            // site — no request context exists on the tick that reaches here.
            // Warrant in `outbox-dispatcher-scope.ts`.
            {
                ...dispatcherAckCasOptions(id, 'in_flight', claimed.claimedBy, claimed.claimedAt),
                context: DISPATCHER_SYSTEM_CONTEXT,
            },
        );

        // Did the conditional write land? `IDataEngine.update` declares its
        // return as `any`, so the row itself is the only contract-safe answer.
        // The detector is the pair (status, attempts), not status alone: a retry
        // ack's post-state IS `pending`, the status a reaped row already has, so
        // only the recorded attempt tells the two apart.
        const after = (await this.engine.findOne(this.objectName, {
            where: { id },
            fields: ['status', 'attempts'],
        }, { context: DISPATCHER_SYSTEM_CONTEXT })) as Pick<DeliveryRow, 'status' | 'attempts'> | null;
        if (!after || after.status !== patch.status || (after.attempts ?? 0) !== attempts) {
            throw new HttpAckError(httpAckLostClaimMessage(id, after?.status ?? 'unknown'), 'DELIVERY_NOT_ELIGIBLE');
        }
    }

    /**
     * The deprecated credential-less ack (#17634): a by-id write with no
     * ownership check, unchanged — kept so a caller written against the
     * two-argument `ack()` keeps working. `HttpDispatcher` never takes this path.
     */
    private async ackById(id: string, result: HttpAckResult): Promise<void> {
        const current = (await this.engine.findOne(this.objectName, {
            where: { id },
            fields: ['attempts'],
        }, { context: DISPATCHER_SYSTEM_CONTEXT })) as { attempts?: number } | null;
        if (!current) return;

        await this.engine.update(
            this.objectName,
            attemptPatch(result, (current.attempts ?? 0) + 1),
            // Single-record write, audited under the `update` op. Declared a
            // global-sweep site — no request context reaches it. Warrant in
            // `outbox-dispatcher-scope.ts`.
            { ...dispatcherAckOptions(id), context: DISPATCHER_SYSTEM_CONTEXT },
        );
    }

    async list(filter?: { status?: HttpDeliveryStatus; source?: string }): Promise<HttpDelivery[]> {
        const where: Record<string, unknown> = {};
        if (filter?.status) where.status = filter.status;
        if (filter?.source) where.source = filter.source;
        const rows = (await this.engine.find(
            this.objectName,
            { where },
            { context: OUTBOX_SYSTEM_CONTEXT },
        )) as DeliveryRow[];
        return rows.map((r) => this.toDelivery(r));
    }

    /**
     * [#10740] The one request-reachable write on `sys_http_delivery`, and the
     * only site in this class that is tenant-SCOPED rather than declared
     * global.
     *
     * `POST /api/v1/webhooks/redeliver` serves a signed-in caller entitled to
     * administer webhooks, in the organization that caller was admitted in
     * (`plugin-webhooks`' `redeliver-entitlement.ts`), so on a walled
     * deployment the caller's organization is exactly the predicate this
     * write is missing — and `options.tenantId` supplies it, to the reads
     * as well as the write. ⛔ `bypassTenantAudit` is NOT an option here: the
     * two produce the same silence in the log, and the audit line is the only
     * thing that would ever report this hole. See {@link RedeliverOptions}.
     *
     * Scoping the READS is what makes the refusal fail-closed and quiet: a row
     * belonging to another organization is not found (`RESOURCE_NOT_FOUND`),
     * so the endpoint neither replays it nor confirms it exists. It is also
     * what keeps the guard honest — the producer veto never sees a row the
     * caller may not read.
     *
     * [#21908] Every engine call here also carries the explicit system opt-in
     * ({@link REDELIVER_SYSTEM_CONTEXT}). Until now they reached the data engine
     * with no principal and no opt-in and passed the security middleware only
     * through its principal-less hand-off (ADR-0096 E1), which D5 closes; the
     * caller's own principal is no answer, because no member grant exists on
     * `sys_http_delivery`. The door keeps its authorization (an authenticated
     * session, else `401`) and the producer's veto still runs before the write.
     * Two things the opt-in would otherwise change are held where they were:
     *
     *  - the REACH. `tenantId` stays on the bag of every call below, the
     *    driver-level scope it always was. The opt-in replaces the hand-off,
     *    not this scope, so a row in another organization is still not found.
     *  - the AUDIT. For an `isSystem` write the engine fills in
     *    `bypassTenantAudit: true` on an object outside the tenant-audit
     *    inventory, which `sys_http_delivery` is. That would silence exactly
     *    the line {@link RedeliverOptions} keeps for a caller with no tenant, so
     *    the write states `bypassTenantAudit: false` itself: an explicit value
     *    is never overwritten by that fill-in, and the driver still audits an
     *    unscoped redeliver.
     */
    async redeliver(id: string, options: RedeliverOptions): Promise<HttpDelivery> {
        // One options bag for every engine call below, so the read that decides
        // the refusal and the write that acts on it can never disagree about
        // which tenant is asking.
        const scope = { tenantId: options.tenantId };
        const current = (await this.engine.findOne(this.objectName, {
            where: { id },
            ...scope,
        }, { context: REDELIVER_SYSTEM_CONTEXT })) as DeliveryRow | null;
        if (!current) {
            throw new HttpRedeliverError(`Delivery row '${id}' not found`, 'RESOURCE_NOT_FOUND');
        }
        // [#8069] Every refusal runs BEFORE the reset UPDATE — a refused
        // redelivery leaves the row exactly as it was, `dead` reason included.
        await assertRedeliverAllowed(this.toDelivery(current), options.guard);
        // [#11009] `multi: true`, deliberately, and it is the compare-and-set
        // half of this method's check-then-act: the status predicate re-states
        // the terminal requirement AT THE WRITE so a row that changed under us
        // (the dispatcher's tick claims `pending` rows into `in_flight`
        // continuously) is NOT reset. On the by-id path (`multi: false`) this
        // exact predicate was silently discarded — `driver.update` binds only
        // the id — so the guard evaluated to nothing and a mid-flight claim
        // was overwritten while redeliver reported success; the engine now
        // REFUSES that spelling outright. The predicate path
        // (`driver.updateMany`) compiles every `where` key, `id` equality
        // included, so the reset lands only if the row is still terminal.
        // A miss writes 0 rows and the read-back below reports the refusal
        // (`DELIVERY_NOT_ELIGIBLE`) instead of a false success.
        // [#21908] Typed with the two driver pass-through keys it carries: the
        // caller's tenant as the statement's scope, and the tenant audit held
        // armed explicitly — see the method docs.
        const resetOptions: EngineUpdateOptions & { tenantId: string | undefined; bypassTenantAudit: false } = {
            where: { id, status: { $in: ['success', 'failed', 'dead'] } },
            multi: true,
            ...scope,
            bypassTenantAudit: false,
            context: REDELIVER_SYSTEM_CONTEXT,
        };
        await this.engine.update(
            this.objectName,
            {
                status: 'pending',
                attempts: 0,
                claimed_by: null,
                claimed_at: null,
                next_retry_at: null,
                last_attempted_at: null,
                response_code: null,
                response_body: null,
                error: null,
                // The new attempt belongs to whoever asked for it: none for a person.
                record_change_chain: currentRecordChangeChain() ?? null,
            },
            resetOptions,
        );
        const after = (await this.engine.findOne(this.objectName, {
            where: { id },
            ...scope,
        }, { context: REDELIVER_SYSTEM_CONTEXT })) as DeliveryRow | null;
        if (!after || after.status !== 'pending') {
            throw new HttpRedeliverError(`Delivery row '${id}' state changed during redeliver`, 'DELIVERY_NOT_ELIGIBLE');
        }
        return this.toDelivery(after);
    }

    private toDelivery(r: DeliveryRow, headerColumns?: Map<string, unknown>): HttpDelivery {
        // [#8118] On the claim path the read-back row no longer carries
        // `headers_json` (`internal: true`) — the value arrives through the
        // privileged per-batch read instead. Parse semantics are IDENTICAL for
        // both sources on purpose: this is one column with two doors, not two
        // formats. Rows materialised WITHOUT the map (`list()`, `redeliver()`)
        // yield `headers: undefined` under a redacting engine — the redacted
        // view, which is the surface narrowing #8118 rules; the dispatcher
        // never sends from those.
        const headersJson = headerColumns
            ? (headerColumns.get(r.id) as string | null | undefined)
            : r.headers_json;
        return {
            id: r.id,
            source: r.source,
            refId: r.ref_id,
            dedupKey: r.dedup_key,
            label: r.label ?? undefined,
            url: r.url,
            method: r.method ?? undefined,
            headers: headersJson ? JSON.parse(headersJson) : undefined,
            signature: r.signature ?? undefined,
            timeoutMs: r.timeout_ms ?? undefined,
            payload: JSON.parse(r.payload_json),
            organizationId: r.organization_id ?? undefined,
            status: r.status,
            attempts: r.attempts,
            claimedBy: r.claimed_by ?? undefined,
            claimedAt: r.claimed_at ?? undefined,
            nextRetryAt: r.next_retry_at ?? undefined,
            lastAttemptedAt: r.last_attempted_at ?? undefined,
            responseCode: r.response_code ?? undefined,
            responseBody: r.response_body ?? undefined,
            error: r.error ?? undefined,
            recordChangeChain: readRecordChangeChain(r.record_change_chain),
            createdAt: toEpochMs(r.created_at),
            updatedAt: toEpochMs(r.updated_at),
        };
    }
}

/**
 * The row patch that records one attempt's outcome — shared by both arities of
 * {@link SqlHttpOutbox.ack}, so the conditional write and the by-id write cannot
 * drift into two readings of one {@link HttpAckResult}. No `updated_at` (#4765 —
 * see the class docs).
 */
function attemptPatch(result: HttpAckResult, attempts: number) {
    let status: HttpDeliveryStatus;
    let nextRetryAt: number | null;
    let error: string | null;

    if (result.success) {
        status = 'success';
        nextRetryAt = null;
        error = null;
    } else if (result.dead) {
        status = 'dead';
        nextRetryAt = null;
        error = result.error ?? null;
    } else {
        status = 'pending';
        nextRetryAt = result.nextRetryAt ?? null;
        error = result.error ?? null;
    }

    return {
        status,
        attempts,
        last_attempted_at: Date.now(),
        claimed_by: null,
        claimed_at: null,
        response_code: result.httpStatus ?? null,
        response_body: result.responseBody ?? null,
        next_retry_at: nextRetryAt,
        error,
    };
}
