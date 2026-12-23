// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Generic outbound-HTTP delivery outbox (ADR-0018 M3).
 *
 * This is the *raw HTTP callout* counterpart to the notification outbox
 * (`outbox.ts`, which is recipient/channel-centric). It stores rows that must
 * be POSTed (or any method) exactly once — modulo at-least-once + receiver-side
 * idempotency — with retry / backoff / dead-letter handled by the shared
 * {@link HttpDispatcher}.
 *
 * Rows are signed, never keyed: the HMAC signature is computed once at enqueue
 * and the signing secret is discarded (#7722) — see {@link HttpDelivery.signature}.
 *
 * It generalises the original `plugin-webhooks` outbox so two callers share one
 * reliable substrate:
 *   - the Flow `http` node executor (`@objectstack/service-automation`), and
 *   - webhook fan-out (`@objectstack/plugin-webhooks`),
 *
 * which is exactly the "build the reliability machinery once, reuse it
 * everywhere" decision in ADR-0018 §4. Webhook-specific concepts collapse onto
 * generic fields: `webhookId`→`refId`, `eventId`→`dedupKey`, `eventType`→`label`,
 * `secret`→`signingSecret`.
 */

import type { RecordChangeChain } from '@objectstack/core';
import { BulkDataEventType, DataEventType } from '@objectstack/spec/api';

/**
 * [#40711] The label a webhook TEST delivery carries (`plugin-webhooks`'
 * test-send door, `POST /api/v1/webhooks/test`): its `X-Objectstack-Event`
 * header, and the one event value that is not a data event. Exported so the
 * vocabulary and the object's option read it from one place; the producer
 * spells it on its side, and its real-engine test pins that the two agree.
 */
export const HTTP_DELIVERY_TEST_EVENT = 'webhook.test';

/**
 * [#39526] The values `sys_http_delivery.event` stores: the platform's
 * data-event vocabulary, per-record and bulk — exactly what a webhook
 * delivery's `label` carries (the auto-enqueuer writes `event.type` there).
 * Read from the spec enums, never re-listed, so a new data event cannot be
 * missed here; the object's select reads its options from the same list.
 * [#40711] Plus the test send's {@link HTTP_DELIVERY_TEST_EVENT}, so a test
 * delivery shows its translated name in Setup rather than an empty Event.
 */
export const HTTP_DELIVERY_EVENT_VALUES: readonly string[] = [
    ...DataEventType.options,
    ...BulkDataEventType.options,
    HTTP_DELIVERY_TEST_EVENT,
];

const HTTP_DELIVERY_EVENTS: ReadonlySet<string> = new Set(HTTP_DELIVERY_EVENT_VALUES);

/**
 * [#39526] The `event` a delivery row stores, derived from its `label` at
 * insert: the label itself when it is one of {@link HTTP_DELIVERY_EVENT_VALUES}
 * (a data event, or a webhook test send), otherwise `null` — a flow `http`
 * node's `flow:<node>` label, any other
 * producer's free text, or no label at all.
 *
 * Derived here, in the outbox, rather than passed by each producer: the
 * column is a display projection of `label` (Setup shows its translated
 * name, beside the raw label the receiving system matches on), so one write
 * site keeps the two from disagreeing, no producer learns a new input, and a
 * value outside the select's options is never handed to the insert.
 */
export function httpDeliveryEventOf(label: string | null | undefined): string | null {
    return typeof label === 'string' && HTTP_DELIVERY_EVENTS.has(label) ? label : null;
}

/**
 * Lifecycle state of a delivery row.
 *
 * [#8069] Deliberately UNCHANGED by the drop-record work. A subscription
 * dropped for an unresolvable signing secret is recorded as `dead` carrying
 * its cause in {@link HttpDelivery.error}, not as a new never-sendable member
 * of this union — the maintainer's ruling of 2026-08-12 admits a new lifecycle
 * state only if the reason column cannot carry the cause, and it can (`error`
 * is an unbounded textarea already surfaced by `sys_http_delivery`'s
 * "Failures" list view, which filters `status in (failed, dead)` and shows
 * `error` as a column). What distinguishes a parked row from a row the
 * dispatcher killed is {@link HttpDelivery.attempts} — see
 * {@link assertHttpRedeliverable}.
 */
export type HttpDeliveryStatus =
    | 'pending'
    | 'in_flight'
    | 'success'
    | 'failed'
    | 'dead';

export interface HttpDelivery {
    /** UUID — also doubles as the receiver-side idempotency key (`X-Objectstack-Delivery`). */
    id: string;
    /**
     * Provenance domain — e.g. `'webhook'` | `'flow'`. Combined with `dedupKey`
     * for the uniqueness constraint, and used (with `refId`) for partition
     * affinity so rows from one source/anchor stay in-order.
     */
    source: string;
    /**
     * Partition / ordering anchor within `source` — the webhook id, the flow id,
     * etc. `hash(refId) mod partitionCount` picks the partition.
     */
    refId: string;
    /** UNIQUE(source, dedup_key) prevents double-enqueue. */
    dedupKey: string;
    /**
     * Human/diagnostic label, e.g. an event type (`data.record.created`) or a
     * `flow:node` id. Surfaced on the `X-Objectstack-Event` header when present.
     */
    label?: string;
    /** Destination URL (snapshotted on enqueue — config edits don't rewrite live rows). */
    url: string;
    /** HTTP method — defaults to POST. */
    method?: string;
    /**
     * Custom headers — the ordinary place a credential (`Authorization:
     * Bearer …`) goes, whichever producer authored them (a `WebhookSchema`
     * `headers` map, or a flow `http` node's values, rendered per run before
     * the enqueue).
     *
     * [#8118] On engine-backed storage the row column (`headers_json`) is
     * declared `internal: true`, so the generic data path never returns it.
     * Consequence for THIS field: `claim()` results carry the map VERBATIM —
     * the dispatch path is fail-closed, a delivery never goes out missing an
     * authored header — while `list()` / `redeliver()` results are the
     * redacted view (`headers: undefined`) under a redacting engine. The
     * in-memory outbox stores no engine-readable row, so it has nothing to
     * redact.
     */
    headers?: Record<string, string>;
    /**
     * Pre-computed `X-Objectstack-Signature` value (`sha256=<hex>`), or absent
     * for an unsigned delivery.
     *
     * **A delivery row never holds the signing secret** (#7722). The body is
     * fixed at enqueue and never rewritten — retries and `redeliver()` replay
     * the same bytes — so the HMAC has exactly one correct value, and the outbox
     * computes it once, at enqueue, from {@link EnqueueHttpInput.signingSecret}.
     * What lands on the row is the signature: a one-way function of
     * (body, secret) that the receiver is handed on the wire anyway, so it
     * authenticates this payload without being usable to forge another. The
     * secret stays with the subscriber that owns it instead of being copied onto
     * every attempt, where it used to sit in cleartext for anyone who could read
     * `sys_http_delivery`.
     */
    signature?: string;
    /** Per-request timeout in ms. */
    timeoutMs?: number;
    /** JSON-serialisable body. */
    payload: unknown;
    /**
     * [#13546] Organization this delivery row belongs to — the read-back of
     * the row's kernel-provisioned `organization_id` tenant column, which is
     * the column the cross-organization wall on {@link IHttpOutbox.redeliver}
     * scopes by (#10740). Absent for a row of no organization
     * (`organization_id = NULL`).
     * Mirrors `NotificationDeliveryRecord.organizationId` on the sibling
     * notification outbox.
     */
    organizationId?: string;

    /** Lifecycle state. */
    status: HttpDeliveryStatus;
    /**
     * Number of attempts made so far (0 before first attempt).
     *
     * [#8069] **Load-bearing beyond diagnostics.** `ack()` — the only writer of
     * a terminal status — increments this with every outcome it records
     * (#17634: never for a claim it no longer holds), so a row that is
     * terminal (`success` / `failed` / `dead`) with `attempts === 0` never came
     * from the dispatch path: it was **parked** by
     * {@link IHttpOutbox.recordUndeliverable} and has never existed on the
     * wire. {@link assertHttpRedeliverable} reads exactly that pair, which is
     * why this counter is part of the contract and not an implementation
     * detail. See {@link HttpDeliveryStatus} for why the pair is used instead
     * of a new lifecycle state.
     */
    attempts: number;
    /** Node id currently working on this row, when `status = in_flight`. */
    claimedBy?: string;
    /** Wall-clock ms when the row was claimed. */
    claimedAt?: number;
    /** Earliest ms at which this row becomes eligible for the next attempt. */
    nextRetryAt?: number;
    /** Wall-clock ms of the last attempt (success or fail). */
    lastAttemptedAt?: number;
    /** HTTP status code from the most recent attempt. */
    responseCode?: number;
    /** Truncated response body for diagnostics. */
    responseBody?: string;
    /** Last transport / timeout error message. */
    error?: string;
    /**
     * The record-change chain the row was enqueued in (`@objectstack/core`),
     * absent outside every chain. The store reads it from the scope `enqueue()`
     * runs in; the dispatcher handles the row inside it. A store that does not
     * keep it starts a new chain at each delivery.
     */
    recordChangeChain?: RecordChangeChain;

    createdAt: number;
    updatedAt: number;
}

export interface EnqueueHttpInput {
    source: string;
    refId: string;
    /**
     * [#40712] The stored `sys_webhook` row this delivery is sent for, written
     * to the row's `webhook_id` lookup so the webhook's record page lists its
     * deliveries. That column is plugin-webhooks' extension of
     * `sys_http_delivery` (`sys_webhook` exists only where it is loaded). Set by the webhook producers only (the auto-enqueuer, the
     * test-send door) and only for a webhook that HAS a row: a declared
     * webhook's `declared:…` slot and a flow call leave it absent, and the
     * column is not written (NULL where the extension is registered). Never derived from {@link refId}: that anchor is
     * polymorphic text, and only the producer knows whether it names a row.
     */
    webhookId?: string;
    dedupKey: string;
    label?: string;
    url: string;
    method?: string;
    headers?: Record<string, string>;
    /**
     * HMAC-SHA256 secret. **Consumed, not stored** (#7722): `enqueue()` signs the
     * body with it and persists only the resulting
     * {@link HttpDelivery.signature}. It exists on this input — and nowhere on
     * the delivery row — so a producer can keep owning its secret (a webhook
     * subscriber's, a flow node's) without every attempt taking a cleartext copy.
     */
    signingSecret?: string;
    timeoutMs?: number;
    payload: unknown;
    /**
     * [#13546] Organization this delivery belongs to. Lands on the row's
     * kernel-provisioned `organization_id` tenant column — the column the
     * cross-organization wall on {@link IHttpOutbox.redeliver} scopes by
     * (#10740). The driver's tenant term is `organization_id = :tenantId`
     * (ADR-0131 D8 — no NULL arm), so a row enqueued WITHOUT one is reached
     * by no tenant-scoped read or redeliver on a walled deployment: an
     * organization-less row on a tenant table is invalid state there
     * (ADR-0131 D1).
     * Producers MUST thread the organization they are acting for whenever
     * they have one: the flow `http` node passes its run's acting tenant
     * (`AutomationContext.tenantId`, the same source as the `notify` node's
     * #11303 repair), the webhook auto-enqueuer its subscription's own
     * organization (`sys_webhook.organization_id`). Threaded, never
     * fabricated: a producer with genuinely no organization — a
     * `single`-posture deployment, a stack before its first organization —
     * leaves it absent, and the row lands NULL — honest under `single`, where
     * there is no wall and no organization for it to belong to.
     *
     * Deliberately OPTIONAL, mirroring `EnqueueDeliveryInput.organizationId`
     * — the sibling notification outbox's identical repair — so the two
     * outboxes in this package keep one convention. The
     * required-but-`undefined`-able shape {@link RedeliverOptions.tenantId}
     * uses was weighed and not chosen: that shape guards a REQUEST-reachable
     * door any forgetful route can call, while this seam's producers are
     * enumerated (the two above), each repaired in the same change to thread
     * the value, and org-less enqueues remain legitimate for org-less
     * deployments. Inherited by {@link UndeliverableHttpInput}, so parked
     * rows are tenant-stamped the same way.
     */
    organizationId?: string;
    /**
     * [#8069] Transport-only discriminator for the ONE seam that carries both
     * kinds of write — `MessagingService.enqueueHttp()`, the single function a
     * producer plugin is handed. When set, this is **not a delivery**: the
     * producer could not obtain the credentials this delivery needed, and the
     * seam routes the input to {@link IHttpOutbox.recordUndeliverable} instead
     * of {@link IHttpOutbox.enqueue}.
     *
     * ⛔ It never reaches `enqueue()`. Both implementations reject it there
     * (see {@link assertEnqueueDeliverable}) rather than ignoring it, because
     * an ignored discriminator is exactly how a row that must never be sent
     * gets minted `pending` — the shape this issue exists to prevent.
     */
    undeliverableReason?: string;
}

/**
 * [#8069] Input for a PARKED row — a delivery that was never sendable, written
 * so the drop leaves a durable record instead of only a log line.
 *
 * `signingSecret` is structurally absent, not merely unused: a parked row is
 * parked *because* the secret could not be resolved, so there is nothing to
 * sign with, and a signature on such a row would be a lie. `undeliverableReason`
 * is absent too — the cause travels as the required {@link reason} here.
 */
export interface UndeliverableHttpInput
    extends Omit<EnqueueHttpInput, 'signingSecret' | 'undeliverableReason'> {
    /**
     * Why this delivery can never be sent. Lands verbatim in
     * {@link HttpDelivery.error} — the existing reason column, which the
     * `sys_http_delivery` "Failures" list view already renders.
     *
     * Owes what an AGENTS.md `error` owes: the consequence, concretely, and the
     * fix. An operator reading this row is the person who has to repair the
     * misconfiguration.
     */
    reason: string;
}

/**
 * Verdict function consulted by {@link IHttpOutbox.redeliver} BEFORE it resets
 * a row — the seam through which a producer that owns configuration the outbox
 * cannot see (a webhook's `sys_webhook` row and its encrypted signing secret)
 * gets to refuse a replay.
 *
 * Returns a human-readable refusal reason, or `undefined` to allow.
 *
 * [#8069] It exists because "is the signing configuration still available?" is
 * not answerable from the delivery row: `service-messaging` deliberately knows
 * nothing about `sys_webhook`. Putting the question here — rather than in the
 * `POST /api/v1/webhooks/redeliver` route — means every caller of
 * `redeliver()` is covered, not just the audited HTTP door. A guard that throws
 * refuses the redelivery: the row is left untouched.
 */
export type RedeliverGuard = (
    row: HttpDelivery,
) => Promise<string | undefined> | string | undefined;

/**
 * [#10740] Everything {@link IHttpOutbox.redeliver} needs from its CALLER —
 * the requesting tenant, and the producer's veto.
 *
 * ## Why the tenant is a REQUIRED property typed `string | undefined`
 * `redeliver` is the one door on `sys_http_delivery` that a request can reach:
 * `POST /api/v1/webhooks/redeliver`, served to a signed-in caller entitled to
 * administer webhooks (`plugin-webhooks`' `redeliver-entitlement.ts`, which
 * also vets the caller's organization). The object is tenant-scoped (the
 * kernel provisions `organization_id`), so on a walled deployment
 * (`OS_TENANCY_POSTURE=isolated|group`) a `redeliver` that does not carry its
 * caller's tenant is an unscoped write reachable by a request — precisely the
 * finding the driver's `auditMissingTenant` gate exists to raise.
 *
 * ⛔ The remedy for that finding is this field, and it is NEVER
 * `bypassTenantAudit`. Silencing the line would leave the hole and remove the
 * only thing that reports it: a scoped write and a bypassed write are
 * indistinguishable from the log, so the flag converts a detectable defect
 * into an undetectable one. The dispatcher-side classification
 * (`outbox-dispatcher-scope.ts`) does not extend here and must not be
 * borrowed — that warrant rests on there being no request context at all.
 *
 * The property is REQUIRED so that omitting it cannot compile, and typed
 * `string | undefined` so a genuinely tenant-less caller (an unwalled
 * single-tenant deployment, an internal tool, a test) has to write
 * `tenantId: undefined` and mean it. An optional property would let the
 * dangerous case — a request path that simply forgot — pass type-checking
 * silently, which is the shape this contract change exists to remove.
 *
 * ⚠️ Passing `undefined` is honest, not a bypass: the write stays unscoped and
 * the audit line still fires. That is the intended behaviour on a deployment
 * that cannot resolve an organization for the caller — the gap is reported
 * rather than hidden.
 */
export interface RedeliverOptions {
    /**
     * Organization id of the caller requesting the replay, threaded to the
     * driver as `DriverOptions.tenantId`. `undefined` only when the caller
     * genuinely has no tenant (see the interface docs).
     */
    tenantId: string | undefined;
    /** Optional producer verdict; see {@link RedeliverGuard}. */
    guard?: RedeliverGuard;
}

export interface HttpClaimOptions {
    /** Identifier of the node doing the claim (for `claimedBy`). */
    nodeId: string;
    /** Max rows to claim per call. */
    limit: number;
    /**
     * Partition assignment for this worker. Only rows whose
     * `hash(refId) mod count === index` are claimed. Omit to claim across all
     * partitions (single-node mode).
     */
    partition?: { index: number; count: number };
    /** Visibility timeout — claimed rows revert to pending after this many ms. */
    claimTtlMs: number;
    /** "Now" reference, ms since epoch. Defaults to Date.now(). */
    now?: number;
    /**
     * [#17623] Skip the visibility-timeout reap this call otherwise runs before
     * claiming. Default `false`: a direct `claim()` stays self-contained — the
     * call that wants stale `in_flight` rows back is the one that recovers them.
     *
     * A caller that already ran {@link IHttpOutbox.reap} for this pass passes
     * `true`. `HttpDispatcher` reaps once per tick and then claims every
     * partition; the reap is environment-wide — its predicate names no
     * partition — so repeating it per claim recovers nothing the first run did
     * not, and on an idle outbox with the default 8 partitions it was 8 of a
     * tick's 16 statements.
     */
    skipReap?: boolean;
}

/** [#17623] Options for {@link IHttpOutbox.reap}. */
export interface HttpReapOptions {
    /** Visibility timeout — `in_flight` rows claimed longer ago than this revert to `pending`. */
    claimTtlMs: number;
    /** "Now" reference, ms since epoch. Defaults to Date.now(). */
    now?: number;
}

/** [#28383] Options for {@link IHttpOutbox.hasDueWork}. */
export interface HttpDueWorkOptions {
    /** "Now" reference, ms since epoch. Defaults to Date.now(). */
    now?: number;
}

/** [#29919] Options for {@link IHttpOutbox.nextDueAt}. */
export interface HttpNextDueOptions {
    /** Visibility timeout — an `in_flight` row becomes reapable once claimed longer ago than this. */
    claimTtlMs: number;
    /** "Now" reference, ms since epoch. Defaults to Date.now(). */
    now?: number;
}

export interface HttpAckSuccess {
    success: true;
    httpStatus: number;
    responseBody?: string;
    durationMs: number;
}

export interface HttpAckFailure {
    success: false;
    httpStatus?: number;
    responseBody?: string;
    error?: string;
    durationMs: number;
    /** Computed by the dispatcher per the retry schedule, or undefined for dead. */
    nextRetryAt?: number;
    /** Marks the row terminal — no more attempts. */
    dead?: boolean;
}

export type HttpAckResult = HttpAckSuccess | HttpAckFailure;

/**
 * [#17634] The claim credential — the (`claimedBy`, `claimedAt`) pair a store
 * stamps on a row when {@link IHttpOutbox.claim} takes it — handed back to
 * {@link IHttpOutbox.ack} so the outcome is written only while that claim still
 * holds the row. It is exactly the pair the notification outbox's
 * `ClaimedDeliveryRecord` guarantees for `INotificationOutbox.ack` (commit d9cf78eaa), with
 * the same meaning:
 *
 *  - ownership is proven by ROUND-TRIPPING what `claim()` returned, never by the
 *    caller supplying an identity it had to know — hand back the claimed row
 *    itself, which is structurally one;
 *  - the pair identifies one CLAIM, not one node: `claimedAt` is what refuses a
 *    late ack even when the SAME node re-claimed its own reaped row — the
 *    outcome belongs to the attempt, and a re-claim is a new attempt.
 *
 * A credential rather than a claimed-record type because `claim()` keeps
 * declaring `HttpDelivery[]`, whose `claimedBy` / `claimedAt` are optional:
 * narrowing that declared return type would stop every subclass override of a
 * built-in store's `claim()` that declares the old one from compiling.
 */
export interface HttpClaimCredential {
    /** Node id the claim stamped — {@link HttpDelivery.claimedBy} on the claimed row. */
    claimedBy: string;
    /** Claim instant (ms) the claim stamped — {@link HttpDelivery.claimedAt} on the claimed row. */
    claimedAt: number;
}

/**
 * [#17634] Error raised by {@link IHttpOutbox.ack} when it is handed a claim
 * credential and the row is no longer held by that claim — or was never
 * claimed — so the outcome was NOT recorded.
 *
 * `DELIVERY_NOT_ELIGIBLE` is this package's registered ADR-0112 code for "this
 * delivery row's state does not permit the requested operation", already raised
 * by {@link HttpRedeliverError} and by the notification outbox's
 * `NotificationAckError`. Reused, not minted: one concept, one spelling for a
 * caller to match on.
 */
export class HttpAckError extends Error {
    constructor(
        message: string,
        readonly code: 'DELIVERY_NOT_ELIGIBLE',
    ) {
        super(message);
        this.name = 'HttpAckError';
    }
}

/**
 * [#17634] Refuse a claim credential that is not one — the runtime half of
 * {@link HttpClaimCredential}, for JS callers and casts. In ONE place both
 * stores call, before any read or write.
 */
export function assertHttpClaimCredential(id: string, claimed: HttpClaimCredential): void {
    if (typeof claimed?.claimedBy !== 'string' || typeof claimed?.claimedAt !== 'number') {
        throw new HttpAckError(
            `Delivery row '${id}': the claim credential passed to ack() is incomplete (claimedBy + claimedAt). `
                + 'ack() proves the claim it completes by handing back the pair claim() stamped on the row. '
                + 'Nothing was written.',
            'DELIVERY_NOT_ELIGIBLE',
        );
    }
}

/**
 * [#17634] The refusal message for a row that is not `in_flight` when a
 * credentialed ack runs — reaped back to `pending` and not re-claimed yet,
 * already terminal, or never claimed. In ONE place both stores call, so the two
 * cannot drift into two wordings for one refusal.
 */
export function httpAckNotClaimedMessage(id: string, status: HttpDeliveryStatus | 'unknown'): string {
    return (
        `Delivery row '${id}' is '${status}', not 'in_flight': ack() was handed a claim credential and `
        + 'this row is not claimed, so NOTHING was written. Expected when a slow send outruns `claimTtlMs` '
        + 'and the visibility-timeout reap returns the row to the queue: whoever claims it next sends it '
        + 'again.'
    );
}

/**
 * [#17634] The refusal message for a row that IS `in_flight`, but under a
 * different claim — reaped and re-claimed while the send ran, by another node
 * or by this node's own later claim — or that changed between the ownership
 * read and the conditional write. In ONE place both stores call.
 */
export function httpAckLostClaimMessage(id: string, status: HttpDeliveryStatus | 'unknown'): string {
    return (
        `Delivery row '${id}' is no longer held by the claim this ack completes (it now reads `
        + `'${status}'), so the ownership-checked conditional update matched no row and NOTHING was `
        + 'written — this attempt was not recorded and the row belongs to whoever holds it now. '
        + 'Expected when a slow send outruns `claimTtlMs` and the row is reaped and re-claimed.'
    );
}

/**
 * Error raised by `IHttpOutbox.redeliver` when the requested row is either
 * missing or in a non-terminal state.
 */
export class HttpRedeliverError extends Error {
    constructor(
        message: string,
        readonly code: 'RESOURCE_NOT_FOUND' | 'DELIVERY_NOT_ELIGIBLE' | 'DELIVERY_NEVER_SENT',
    ) {
        super(message);
        this.name = 'HttpRedeliverError';
    }
}

/**
 * [#8069] The `redeliver()` refusal, in ONE place both implementations call.
 *
 * ## What it refuses, and why that predicate
 * `redeliver` means *send this again*. A terminal row with `attempts === 0` was
 * never sent a first time — {@link IHttpOutbox.ack}, the only writer of a
 * terminal status, increments `attempts` with every outcome it records, so
 * the pair (terminal, 0 attempts) is reachable only through
 * {@link IHttpOutbox.recordUndeliverable}. Such a row is a **record of a
 * delivery that was refused before it ever existed on the wire**, and resetting
 * it to `pending` is not a replay: it is a FIRST delivery conjured by an
 * operator button, bypassing every check the enqueue path applies.
 *
 * ## Why this is a security refusal and not a tidiness one
 * A parked row has no {@link HttpDelivery.signature}, because the signature is
 * computed at enqueue from the very secret that could not be resolved (#7722,
 * #7799). `POST /api/v1/webhooks/redeliver` admits a caller with edit
 * (`update`) access to `sys_webhook`, as decided by
 * `packages/plugins/plugin-webhooks/src/redeliver-entitlement.ts`. Without this
 * refusal, making the drop durable would hand any such webhook administrator a
 * button that delivers the webhook UNSIGNED — reopening #7799 through a door
 * nobody would think to audit. **An unsigned redelivery is strictly worse than
 * an unrecorded drop**, which is why this guard lands with — and logically
 * before — the durable record itself.
 *
 * ## Why `attempts`, not "row has no signature"
 * `signature === undefined` is AMBIGUOUS: it also means "authored unsigned",
 * which is a legitimate configuration (`secret` is optional on the webhook
 * envelope), and refusing those would break a working feature. `attempts === 0`
 * on a terminal row is unambiguous and needs no new column and no new lifecycle
 * state. It is also fail-closed under the ambiguity that remains: a parked row
 * that somehow carried a signature would still be refused.
 */
export function assertHttpRedeliverable(row: HttpDelivery): void {
    if (row.status !== 'success' && row.status !== 'failed' && row.status !== 'dead') {
        throw new HttpRedeliverError(
            `Delivery row '${row.id}' is '${row.status}', expected one of: success, failed, dead`,
            'DELIVERY_NOT_ELIGIBLE',
        );
    }
    if (row.attempts === 0) {
        // [#34243] The sentence names no cause of its own: a row is parked for
        // an unresolvable signing secret OR for a retired GET method (#34098),
        // and only the reason recorded on the row says which.
        throw new HttpRedeliverError(
            `Delivery row '${row.id}' was never sent — it is a PARKED record of a delivery that `
                + 'could not be prepared (0 attempts), not a delivery that failed. Reason recorded on '
                + `the row: ${row.error ?? '(none recorded)'}. Redelivering it would send the payload `
                + 'for the first time, past the preparation that failed, and a parked row carries no HMAC '
                + 'signature — so the delivery would go out UNSIGNED, which is never allowed. Fix the cause '
                + 'the recorded reason names instead; once it is fixed, future events are delivered signed.',
            'DELIVERY_NEVER_SENT',
        );
    }
}

/**
 * [#8069] The full pre-write refusal for `redeliver()`: the row-local check
 * above, then the producer's {@link RedeliverGuard}.
 *
 * Ordering is deliberate — the row-local refusal never needs I/O and never
 * needs a guard to be wired, so a deployment whose producer registered no guard
 * still refuses parked rows. The guard adds what the row cannot answer: whether
 * the configuration this delivery was signed against still exists.
 *
 * A guard that THROWS refuses the redelivery. That is fail-closed on purpose:
 * a guard whose own lookup failed does not know the configuration is available,
 * and "we could not check" must never read as "allowed".
 */
export async function assertRedeliverAllowed(
    row: HttpDelivery,
    guard?: RedeliverGuard,
): Promise<void> {
    assertHttpRedeliverable(row);
    if (!guard) return;
    let refusal: string | undefined;
    try {
        refusal = await guard(row);
    } catch (err) {
        throw new HttpRedeliverError(
            `Delivery row '${row.id}' cannot be redelivered: its producer's configuration check `
                + `failed, so it is unknown whether this delivery can still be signed — refusing `
                + `rather than sending, because a check that could not run never reads as allowed. `
                + `Cause: ${(err as Error)?.message ?? String(err)}`,
            'DELIVERY_NOT_ELIGIBLE',
        );
    }
    if (refusal !== undefined) {
        throw new HttpRedeliverError(
            `Delivery row '${row.id}' cannot be redelivered: ${refusal}`,
            'DELIVERY_NOT_ELIGIBLE',
        );
    }
}

/**
 * [#8069] Reject a parked-row discriminator that reached the delivery door.
 *
 * {@link EnqueueHttpInput.undeliverableReason} is routed away by
 * `MessagingService.enqueueHttp()`. If it arrives here anyway, the routing was
 * bypassed or broken, and the row about to be minted is a `pending` unsigned
 * delivery for a subscription whose credentials are missing. Refuse loudly
 * rather than silently dropping the flag.
 */
export function assertEnqueueDeliverable(input: EnqueueHttpInput): void {
    if (input.undeliverableReason !== undefined) {
        throw new Error(
            'IHttpOutbox.enqueue: input carries `undeliverableReason` — a row that must NEVER be sent '
                + 'cannot be minted `pending`. Route it to recordUndeliverable() instead. '
                + `Reason was: ${input.undeliverableReason}`,
        );
    }
}

/**
 * Pluggable storage backend for outbound-HTTP delivery rows. Implementations
 * MUST make `claim()` atomic across concurrent callers — that property is the
 * exactly-once guarantee.
 */
export interface IHttpOutbox {
    /**
     * Insert a new delivery row. Implementations MUST treat `(source, dedupKey)`
     * as unique and silently converge duplicates. Returns the row id (existing
     * or new).
     */
    enqueue(input: EnqueueHttpInput): Promise<string>;

    /**
     * [#8069] Record a delivery that can **never** be sent, so a dropped
     * subscription leaves a durable trace instead of only a log line.
     *
     * Writes the row terminal on arrival — `status: 'dead'`, `attempts: 0`,
     * `error: input.reason`, no signature — and it is therefore never claimed
     * by a dispatcher and never redeliverable (see
     * {@link assertHttpRedeliverable}). Same `(source, dedupKey)` uniqueness as
     * {@link enqueue}, so the same event cannot produce two records.
     *
     * ## Why a second door rather than a flag on `enqueue()`
     * `enqueue()`'s contract is "insert a delivery row that the dispatcher will
     * send". A mode flag that sometimes makes it mint a terminal non-delivery
     * would make the name lie, and the failure mode of a *missed* flag is the
     * exact catastrophe this issue is about — a `pending`, unsigned row for a
     * subscription whose secret could not be resolved. Two named doors make the
     * dangerous outcome unreachable by omission rather than merely discouraged.
     */
    recordUndeliverable(input: UndeliverableHttpInput): Promise<string>;

    /**
     * [#17623] The visibility-timeout recovery on its own: every `in_flight` row
     * whose claim is older than `claimTtlMs` reverts to `pending` with its claim
     * cleared — across the WHOLE store, every partition and every organization.
     * It is the step {@link claim} runs first unless told `skipReap`, exposed so
     * a dispatcher can run it once per pass instead of once per partition.
     *
     * Safe to run at any moment and from any number of nodes, with exactly the
     * claim-TTL semantics {@link claim} already has: it moves only rows already
     * past their timeout, and {@link claim} takes only `pending` rows.
     *
     * Optional, so an outbox written before it keeps working unchanged: the
     * dispatcher probes for it and, when it is absent, lets every claim reap as
     * before — correct, at the per-claim cost. Both built-in stores implement it.
     */
    reap?(opts: HttpReapOptions): Promise<void>;

    /**
     * [#28383] Is ANY row due for dispatch — a `pending` row whose
     * `nextRetryAt` is unset or not after `now`, in ANY partition and
     * organization? Exactly what {@link claim} would take, asked as one read
     * before a dispatcher pays a candidate probe per partition.
     *
     * A read and nothing more: it takes no claim and holds no row, so `false`
     * may be stale the moment it returns. That is the staleness every claim
     * probe already has — a row enqueued just after it is found by the next
     * tick, or at once by the enqueuing process's `wake()`.
     *
     * Optional, so an outbox written before it keeps working unchanged: the
     * dispatcher then probes every partition as before. Both built-in stores
     * implement it.
     */
    hasDueWork?(opts: HttpDueWorkOptions): Promise<boolean>;

    /**
     * [#29919] The earliest instant (ms since epoch) at which a row becomes
     * claimable without anyone writing to the outbox — a `pending` row's
     * `nextRetryAt` still after `now`, or the instant an `in_flight` row's claim
     * passes `claimTtlMs` (already past if no reap has run since) — or `null`
     * when there is none. The dispatcher's loop sleeps no later than
     * this after an idle tick.
     *
     * A read and nothing more, stale the moment it returns like
     * {@link hasDueWork}: a row written afterwards reaches the loop by the
     * writer's `wake()`. Optional: without it the dispatcher sleeps by its idle
     * backoff alone. Both built-in stores implement it.
     */
    nextDueAt?(opts: HttpNextDueOptions): Promise<number | null>;

    /**
     * Atomically claim up to `limit` rows whose `nextRetryAt <= now` (or null)
     * and matching the partition predicate. Claimed rows MUST be marked
     * `in_flight` so concurrent claimers don't see them.
     *
     * [#8118] Claim results MUST carry {@link HttpDelivery.headers} verbatim —
     * this is the dispatch path, and a delivery must never go out missing an
     * authored header. An implementation whose storage redacts the column
     * recovers it through a privileged read (see `SqlHttpOutbox`) or fails the
     * claim loudly; it must not return the row with the map silently absent.
     *
     * [#17634] Every returned row carries its claim credential —
     * `claimedBy` = `opts.nodeId`, `claimedAt` = the claim instant — exactly as
     * the store holds it after the claiming write: a store whose numeric column
     * does not round-trip epoch-ms exactly hands back the value it read, not the
     * `now` it was given. {@link ack} takes that pair back to prove the claim it
     * completes, so an implementation that honours `ack`'s `claimed` argument
     * MUST stamp it on every row.
     */
    claim(opts: HttpClaimOptions): Promise<HttpDelivery[]>;

    /**
     * Record the outcome of ONE dispatch attempt.
     *
     * [#17634] **Pass `claimed`** — the claim credential on the row {@link claim}
     * returned (the row itself will do). With it, `ack` is the ownership-checked
     * completion `INotificationOutbox.ack` performs (commits 1a47a5368, d9cf78eaa):
     *
     * ⛔ **Precondition: the row MUST still be held by that claim.** Two tests,
     * both re-stated IN the conditional write: the row is `in_flight`, AND its
     * (`claimed_by`, `claimed_at`) pair equals `claimed`. Otherwise `ack` throws
     * {@link HttpAckError} (`DELIVERY_NOT_ELIGIBLE`), writes nothing and leaves
     * `attempts` untouched. That covers the late ack whose claim the
     * visibility-timeout reap took back while the send ran — re-claimed by
     * another node that is still sending, or by this node's own later claim
     * (the credential is the PAIR, so `claimedAt` tells two claims by one node
     * apart) — and a claim reaped and not yet re-claimed. A `claimed` missing
     * either member is refused the same way, before any read. An `id` matching
     * no row stays a silent no-op: no state to corrupt, no claim to lose.
     * Implementations MUST re-read what they need (e.g. `attempts`) from the
     * store, and MUST make the ownership test and the write one atomic
     * operation, never a read-then-write.
     *
     * **Without `claimed`** — the arity this method had before #17634 — both
     * built-in stores write by id with no ownership check, exactly as they always
     * did, so a late ack overwrites whatever holds the row now. That arity is
     * deprecated, kept only so callers written against it keep working;
     * `HttpDispatcher` always passes `claimed`. The parameter is optional —
     * rather than a new method or a required argument — so an `IHttpOutbox`
     * implementation written before it keeps compiling and working unchanged (it
     * simply ignores the dispatcher's extra argument), and so a subclass that
     * overrides a built-in store's `ack()` keeps seeing every dispatcher ack.
     */
    ack(id: string, result: HttpAckResult, claimed?: HttpClaimCredential): Promise<void>;

    /**
     * Snapshot accessor for tests / admin tooling. [#8118] Not a dispatch
     * path: under a redacting engine the rows come back WITHOUT
     * {@link HttpDelivery.headers} (the redacted view), and callers must not
     * expect the map here.
     */
    list(filter?: { status?: HttpDeliveryStatus; source?: string }): Promise<HttpDelivery[]>;

    /**
     * Reset a terminal row (`success` / `failed` / `dead`) back to `pending` so
     * the dispatcher re-sends it. Resets `attempts=0`; URL / payload / signature
     * are NOT touched (byte-for-byte replay — the same body carries the same
     * signature). Throws {@link HttpRedeliverError}.
     *
     * [#8069] Implementations MUST call {@link assertHttpRedeliverable} before
     * writing anything, and MUST consult `options.guard` — the producer's
     * verdict on whether the configuration this row depends on is still
     * available — with the same "refuse before you write" ordering. A refused
     * redelivery leaves the row exactly as it was.
     *
     * [#10740] Implementations backed by a tenant-scoped store MUST apply
     * `options.tenantId` to the rows they read and to the row they write, so a
     * caller can only replay a delivery inside its own organization. A row in
     * another tenant is INVISIBLE, not forbidden — the refusal surfaces as
     * `RESOURCE_NOT_FOUND`, which is also what keeps this endpoint from being
     * an existence oracle for other tenants' delivery ids. ⛔ An implementation
     * must never reach for `bypassTenantAudit` here; see
     * {@link RedeliverOptions}.
     *
     * @param options The caller's tenant and the producer's veto.
     */
    redeliver(id: string, options: RedeliverOptions): Promise<HttpDelivery>;
}
