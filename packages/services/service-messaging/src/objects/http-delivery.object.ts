// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { Field, ObjectSchema } from '@objectstack/spec/data';
import { BulkDataEventType, DataEventType } from '@objectstack/spec/api';
import { F } from '@objectstack/spec';
import { HTTP_DELIVERY_TEST_EVENT } from '../http-outbox.js';

/**
 * `sys_http_delivery` — durable outbox row for one outbound-HTTP attempt
 * (ADR-0018 M3).
 *
 * The raw-callout counterpart to `sys_notification_delivery` (recipient/channel
 * deliveries). Shared by the Flow `http` node executor and webhook fan-out so
 * both inherit retry / idempotency / dead-letter from one substrate. Generalises
 * `sys_webhook_delivery`: `webhook_id`→`ref_id`, `event_id`→`dedup_key`,
 * `event_type`→`label`, `secret`→`signature` (#7722 — the row carries the HMAC
 * this delivery sends, never the key that computed it).
 *
 * Designed for the SqlHttpOutbox claim algorithm:
 *   1. Producers INSERT pending rows (dedup'd by `(source, dedup_key)`).
 *   2. The per-partition lock-holder runs:
 *        SELECT id WHERE status='pending' AND partition_key=? AND (next_retry_at <= now OR null)
 *        UPDATE SET status='in_flight' WHERE id IN (...) AND status='pending'  ← atomic claim
 *        POST to target URL
 *        UPDATE SET status=success/pending/dead, attempts=attempts+1, ...
 *
 * `partition_key` is precomputed on enqueue (`hash(ref_id) mod N`) so the
 * dispatcher filters cheaply without DB-side hash functions.
 *
 * @namespace sys
 */
/**
 * [#39526] The admin-language name of each value `event` stores. Typed over
 * the spec's data-event enums, so a new member there fails the build here
 * until it has a name, and the select's options (read from the same enums
 * below) can never refuse a value the outbox derives.
 */
const HTTP_DELIVERY_EVENT_LABELS: Readonly<
    Record<DataEventType | BulkDataEventType | typeof HTTP_DELIVERY_TEST_EVENT, string>
> = {
    'data.record.created': 'Record created',
    'data.record.updated': 'Record updated',
    'data.record.deleted': 'Record deleted',
    'data.record.restored': 'Record restored',
    'data.records.updated': 'Records updated in bulk',
    'data.records.deleted': 'Records deleted in bulk',
    // [#40711] A test delivery sent from the webhook's record in Setup.
    [HTTP_DELIVERY_TEST_EVENT]: 'Test send',
};

export const HttpDelivery = ObjectSchema.create({
    name: 'sys_http_delivery',
    label: 'HTTP Delivery',
    pluralLabel: 'HTTP Deliveries',
    icon: 'globe',
    color: 'teal',
    isSystem: true,
    managedBy: 'engine-owned',
    // ADR-0057: webhook delivery attempts are debugging telemetry — 30d is
    // ample for retry forensics.
    lifecycle: {
        class: 'telemetry',
        retention: { maxAge: '30d' },
    },
    userActions: { create: false, edit: false, delete: false, import: false },
    // Admin-facing copy (Setup → Integrations → HTTP Deliveries). The design
    // reference — a durable outbox row per outbound-HTTP attempt (ADR-0018 M3),
    // written only by this package — lives in the docblock above.
    description: 'Outgoing HTTP calls made by webhooks and flows, one row per call, with its delivery status.',
    // [ADR-0079] The record title is `display_title`, a text formula over the
    // same two columns `titleFormat` named. The pointer used to be `id`: once a
    // renderer honours ADR-0079's order (an explicit `nameField` wins over
    // `titleFormat`), that made the record page's H1 the raw delivery UUID. The
    // retired `titleFormat` template beside it is gone (refused at save and by
    // `os validate`); `http-delivery-display-title.test.ts` holds the formula
    // to the text that template drew.
    displayNameField: 'display_title',
    nameField: 'display_title', // [ADR-0079] canonical primary-title pointer (mirrors deprecated displayNameField)
    highlightFields: ['source', 'event', 'url', 'status', 'attempts', 'next_retry_at'],

    listViews: {
        recent: {
            type: 'grid',
            name: 'recent',
            label: 'Recent',
            data: { provider: 'object', object: 'sys_http_delivery' },
            // [#39423] `error` on every list, not only Failures: a `pending`
            // row waiting for its retry carries the last attempt's error too.
            columns: ['source', 'event', 'label', 'url', 'status', 'attempts', 'response_code', 'error', 'updated_at'],
            sort: [{ field: 'updated_at', order: 'desc' }],
            pagination: { pageSize: 50 },
        },
        failures: {
            type: 'grid',
            name: 'failures',
            label: 'Failures',
            data: { provider: 'object', object: 'sys_http_delivery' },
            columns: ['source', 'event', 'label', 'url', 'status', 'attempts', 'response_code', 'error', 'updated_at'],
            filter: [{ field: 'status', operator: 'in', value: ['failed', 'dead'] }],
            sort: [{ field: 'updated_at', order: 'desc' }],
            pagination: { pageSize: 50 },
        },
        pending: {
            type: 'grid',
            name: 'pending',
            label: 'Pending',
            data: { provider: 'object', object: 'sys_http_delivery' },
            columns: ['source', 'url', 'attempts', 'next_retry_at', 'error', 'updated_at'],
            filter: [{ field: 'status', operator: 'equals', value: 'pending' }],
            sort: [{ field: 'next_retry_at', order: 'asc' }],
            pagination: { pageSize: 50 },
        },
    },

    fields: {
        /**
         * ⛔ No `maxLength`: the platform emits this column itself
         * (`varchar(255)`), so a declared bound is discarded and the SQL driver
         * says so on every boot (#12015). The clean shape is the one every other
         * system object already carries after #12131 — declare the honoured half
         * only.
         */
        id: Field.text({
            label: 'Delivery ID',
            required: true,
            description: 'UUID — also doubles as the receiver-side idempotency key',
        }),

        // [ADR-0079] The record title (`nameField` above). A formula is computed
        // on read and has no stored column. `label` is nullable, so a row
        // without one is titled by its target URL alone rather than failing to
        // evaluate.
        display_title: Field.formula({
            label: 'Title',
            returnType: 'text',
            expression: F`record.label != null ? record.label + ' → ' + record.url : record.url`,
            description: 'Record title: the delivery label, when set, and its target URL (computed on read)',
        }),

        source: Field.text({
            label: 'Source',
            required: true,
            maxLength: 32,
            description: "Provenance domain, e.g. 'webhook' | 'flow'. UNIQUE(source, dedup_key).",
        }),

        // [#31699] 384 = `declared:` (9) + the longest package id the metadata
        // store holds (255, `sys_metadata.package_id`) + `/` + the longest
        // webhook name whose `declared:NAME` fitted the old 128 (119): a
        // declared webhook's reference names its package (`declared:PKG/NAME`),
        // and every name that delivered before still fits. Widening a keyed
        // varchar is the `safe` drift op (`os migrate apply`; dev reconciles
        // it at boot); no stored row changes.
        ref_id: Field.text({
            label: 'Ref ID',
            required: true,
            maxLength: 384,
            description: 'Partition/ordering anchor within source (webhook id, flow id, …)',
        }),

        // [#40712] The webhook this delivery was sent for, as a real reference,
        // so the webhook's record page lists its own deliveries (the related
        // list this lookup derives). `ref_id` cannot key that list: it is
        // polymorphic text (a flow id, a declared webhook's `declared:…` slot).
        // Written once, at insert, by the outbox from the producer's
        // `EnqueueHttpInput.webhookId`: the webhook auto-enqueuer and the
        // test-send door pass the stored `sys_webhook` row's id; a declared
        // webhook has no row and a flow call is no webhook, so both leave it
        // null. `readonly`: the outbox's system-context insert is the only
        // writer. `set_null` (the default, spelled out): deleting a webhook
        // keeps its delivery history in HTTP Deliveries, unlinked, until the
        // 30d retention ages it out.
        // No backfill: earlier rows still name their webhook in `ref_id`, show
        // in HTTP Deliveries, and age out within the same 30 days, so the list
        // fills from the upgrade onward (the `event` column's precedent below).
        webhook_id: Field.lookup('sys_webhook', {
            label: 'Webhook',
            required: false,
            readonly: true,
            deleteBehavior: 'set_null',
            relatedListTitle: 'Recent deliveries',
            relatedListColumns: ['event', 'status', 'response_code', 'attempts', 'updated_at'],
            description:
                'The webhook that sent this delivery. Empty for a flow call and for a webhook declared in code, '
                + 'which has no record of its own.',
        }),

        dedup_key: Field.text({
            label: 'Dedup Key',
            required: true,
            maxLength: 191,
            description: 'UNIQUE(source, dedup_key) for at-most-once enqueue',
        }),

        label: Field.text({
            label: 'Label',
            required: false,
            maxLength: 191,
            description: 'Diagnostic label / event type — surfaced on X-Objectstack-Event',
        }),

        // [#39526] The delivery's event, as a select, so Setup shows a
        // translated name (记录创建) instead of the wire value. A projection of
        // `label`, never a replacement for it: the stored label is also the
        // `X-Objectstack-Event` header the receiving system matches on, so the
        // list views show this column BESIDE `label`, and the raw value stays
        // where it was. Written once, at insert, by the outbox itself
        // (`httpDeliveryEventOf`, `http-outbox.ts`): the label when it is one of
        // the platform's data-event types, null otherwise — a flow `http` node's
        // `flow:<node>` label, a producer's free text. So no producer passes it,
        // and a label outside the vocabulary can never fail the insert. The
        // options are read from `DataEventType` + `BulkDataEventType`
        // (`@objectstack/spec/api`), the same enums the outbox derives from, so
        // the two cannot disagree; the translation extractor reads the
        // evaluated object, so its labels are extracted as any literal's.
        // `readonly`: the outbox's system-context insert is the only writer.
        // No backfill: the table's 30d telemetry retention ages the earlier
        // rows out, and those still show their raw label. No `maxLength`, as
        // `status` below.
        // [#40711] Plus one value outside those enums: `webhook.test`, the
        // label of a test send from Setup (`HTTP_DELIVERY_TEST_EVENT`).
        event: Field.select({
            label: 'Event',
            required: false,
            readonly: true,
            options: ([...DataEventType.options, ...BulkDataEventType.options, HTTP_DELIVERY_TEST_EVENT] as const).map((value) => ({
                value,
                label: HTTP_DELIVERY_EVENT_LABELS[value],
            })),
            description:
                'Which record change sent this delivery. The Label column beside it shows the same event '
                + 'as the receiving system sees it. Empty for a flow call.',
        }),

        url: Field.text({
            label: 'Target URL',
            required: true,
            maxLength: 2048,
            description: 'Snapshotted at enqueue so config edits do not rewrite live rows',
        }),

        method: Field.text({ label: 'Method', required: false, maxLength: 10 }),
        // [#8118] `internal: true` — the authored header map is the ordinary
        // place an `Authorization: Bearer …` goes (#7986), and this table is
        // readable over the ordinary data API (`enable.apiMethods` below), so
        // the engine OMITS the column from every generic read: list, get, an
        // explicit `?select=headers_json`, the write-response bodies — with no
        // system carve-out (#7728's explicit design). The redaction sits at
        // the ROW layer on purpose: it covers `source: 'webhook'` rows
        // (WebhookSchema-authored headers) and `source: 'flow'` rows (per-run
        // interpolated headers that never pass through WebhookSchema) alike.
        // The dispatcher — the one reader that must hand the map to the wire
        // VERBATIM — reads it back through ObjectQL's purpose-built privileged
        // accessor (`resolveInternalField`, the remedy #7728 itself names) on
        // the claim path; see `SqlHttpOutbox.claim()`.
        //
        // Read-side only, deliberately. Storage is untouched: the row still
        // carries the map in cleartext until the 30d telemetry retention above
        // ages it out. `Field.secret()` was measured and REJECTED on #8118 —
        // one orphan `sys_secret` row per delivery with no cascade or
        // retention, a boot-window fail-open on the fire-and-forget enqueue,
        // and a per-row decrypt on every dispatcher tick.
        headers_json: Field.textarea({
            label: 'Headers JSON',
            required: false,
            internal: true,
            description:
                'Authored request headers for this delivery — the ordinary place a credential goes, '
                + 'so never returned on the generic data path. The dispatcher recovers it '
                + "through the engine's privileged accessor on the claim path.",
        }),
        // [#7722] The SIGNATURE, not the key that produced it. This column used
        // to be `signing_secret` — a verbatim copy of the subscriber's shared
        // secret on every attempt row — and this table is readable over the
        // ordinary data API, so reading it recovered the key that authenticates
        // ObjectStack to every receiver. The body is fixed at enqueue and
        // replayed byte-for-byte by retries and redelivery, so the outbox signs
        // once and keeps only the result: `sha256=<hex>`, the same value the
        // receiver is handed on the wire, one-way in the secret.
        signature: Field.text({
            label: 'HMAC Signature',
            required: false,
            maxLength: 128,
            description:
                'X-Objectstack-Signature sent with this delivery (sha256=<hex>). Computed at enqueue; the signing secret is never persisted.',
        }),
        timeout_ms: Field.number({ label: 'Timeout (ms)', required: false }),
        payload_json: Field.textarea({ label: 'Payload JSON', required: true }),

        partition_key: Field.number({
            label: 'Partition',
            required: true,
            description: 'hash(ref_id) mod partitionCount — precomputed for cheap WHERE',
        }),

        // [#8069] The vocabulary is UNCHANGED by the drop-record work, and that
        // is a decision rather than an omission. The maintainer's ruling
        // (2026-08-12) admits a new never-sendable state only if the reason
        // column cannot carry the drop cause — and `error` below carries it
        // fine, which is why no migration-shaped state landed here. A dropped
        // subscription's discarded event is written `dead` with its cause in
        // `error`, so it appears in the existing "Failures" view with no new
        // vocabulary for an operator (or a driver, or a saved filter) to learn.
        //
        // [#39423] A select over exactly those five stored values, so Setup
        // shows a translated label instead of the raw value. Display only:
        // every value, writer, filter and index is unchanged (the sibling
        // `sys_notification_delivery.status` has the same shape under the same
        // kind of outbox writer). `failed` stays a legal member although no
        // `ack()` writes it today. No `maxLength`: the SQL emitter sizes a
        // select's column itself (`varchar(255)`), so a declared 16 would read
        // as a destructive `narrow_varchar` drift on every freshly created
        // table; an existing `varchar(16)` column is left as it is, with no
        // declared bound to compare it to.
        status: Field.select([
            { label: 'Waiting to send', value: 'pending' },
            { label: 'Sending', value: 'in_flight' },
            { label: 'Delivered', value: 'success' },
            { label: 'Failed', value: 'failed' },
            { label: 'Given up', value: 'dead' },
        ], {
            label: 'Status',
            required: true,
            defaultValue: 'pending',
            description:
                'Where this delivery stands. Waiting to send also covers a retry after a failed attempt; '
                + 'Given up means no more attempts will be made, and Error says why.',
        }),

        // [#8069] Part of the redelivery CONTRACT, not just a diagnostic count.
        // `ack()` — the only writer of a terminal status — always increments
        // it, so `status in (success, failed, dead) AND attempts = 0` is
        // reachable only through `SqlHttpOutbox.recordUndeliverable()`: a
        // PARKED row, recording an event that was discarded because its
        // webhook's signing secret could not be resolved. `redeliver()` refuses
        // exactly that pair. It must, because a parked row carries no
        // `signature` (the secret that would have produced one is what went
        // missing) and `POST /api/v1/webhooks/redeliver` is reachable by any
        // webhook administrator — so without the refusal, recording the drop would
        // hand that caller a button that delivers the payload UNSIGNED, reopening
        // #7799 through a door nobody would think to audit.
        attempts: Field.number({
            label: 'Attempts',
            required: true,
            defaultValue: 0,
            description:
                'Number of attempts made so far. 0 on a terminal row means the delivery was PARKED — '
                + 'never sent, and not redeliverable, because it carries no signature; see `error` for the cause.',
        }),

        claimed_by: Field.text({ label: 'Claimed By', required: false, maxLength: 128 }),
        claimed_at: Field.number({ label: 'Claimed At (ms)', required: false }),
        next_retry_at: Field.number({ label: 'Next Retry At (ms)', required: false }),
        last_attempted_at: Field.number({ label: 'Last Attempted At (ms)', required: false }),
        response_code: Field.number({ label: 'HTTP Status', required: false }),
        response_body: Field.textarea({ label: 'Response Body (capped)', required: false }),
        // [#8069] Two authors, one column — and it holds both without a new
        // field. The dispatcher writes the last transport/timeout error here;
        // `recordUndeliverable()` writes why a delivery was never attempted at
        // all (an unresolvable signing secret, an unrecoverable header map).
        // Both are "why this row is not a delivered webhook", both are read by
        // the same operator in the same "Failures" view, and the column is an
        // unbounded textarea, so it carries the remedy text an AGENTS.md
        // `error` owes. That is the measured answer to the ruling's step 3: the
        // reason column CAN carry the drop cause, so no new lifecycle state.
        error: Field.textarea({
            label: 'Error',
            required: false,
            description:
                'Why this row is not a delivered callout: the last transport error, or — on a row with '
                + '0 attempts — why the delivery could never be prepared.',
        }),

        // Builtin audit columns are native TIMESTAMP columns (Postgres/MySQL),
        // so declare them `datetime` and write `Date`s (not epoch-ms numbers,
        // which a real timestamp column rejects). See SqlHttpOutbox.
        created_at: Field.datetime({ label: 'Created At', required: true }),
        updated_at: Field.datetime({ label: 'Updated At', required: true }),
    },

    indexes: [
        { fields: ['source', 'dedup_key'], unique: 'global' },
        // Hot path: claim query
        { fields: ['status', 'partition_key', 'next_retry_at'] },
        // Reaper: scan stale in_flight rows by claimed_at
        { fields: ['status', 'claimed_at'] },
        { fields: ['source', 'ref_id'] },
        // [#40712] A webhook's related list, and the `set_null` walk when one is deleted.
        { fields: ['webhook_id'] },
    ],

    enable: {
        // [ADR-0103] Engine-owned webhook outbox: written only by SqlHttpOutbox
        // (context-less raw-engine writes), never via the generic data API.
        apiMethods: ['get', 'list'],
    },
});

/** Canonical object name — exported so SqlHttpOutbox callers can override. */
export const SYS_HTTP_DELIVERY = 'sys_http_delivery' as const;
