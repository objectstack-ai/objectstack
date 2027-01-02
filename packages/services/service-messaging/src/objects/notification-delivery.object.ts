// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { ObjectSchema, Field } from '@objectstack/spec/data';
import { F } from '@objectstack/spec';

/**
 * `sys_notification_delivery` — the durable outbox (ADR-0030 Layer 4).
 *
 * One row per `(event × recipient × channel)`. The spine of reliable delivery:
 * `emit()` writes rows in `pending`; the `NotificationDispatcher` claims them
 * (`pending → in_flight`), sends via the channel, and acks the outcome
 * (`success` / back to `pending` with a `next_attempt_at` for retry / `dead`
 * once the retry budget is exhausted). Mirrors `sys_webhook_delivery`.
 *
 * `payload` snapshots the rendered notification content at enqueue time so a
 * later edit of the L2 event can't rewrite an in-flight delivery (and so the
 * dispatcher needs no second read to send). Scheduling fields (`claimed_at`,
 * `next_attempt_at`, `last_attempted_at`) are epoch ms; the builtin
 * `created_at` / `updated_at` audit columns are native timestamps.
 */
export const NotificationDelivery = ObjectSchema.create({
    name: 'sys_notification_delivery',
    label: 'Notification Delivery',
    pluralLabel: 'Delivery Log',
    icon: 'send',
    isSystem: true,
    managedBy: 'engine-owned',
    // ADR-0057: pipeline telemetry. TWO windows, because this table
    // interleaves rows that still carry work with rows that never will.
    //
    // [#17611] A tenant with no transport configured for a fanned-out channel
    // dead-letters that channel's row on its FIRST attempt (`attempts: 1`),
    // and every `notify` writes one such row forever after. Measured on a
    // production tenant: 2,876 `email`/`dead` rows at +316/day, zero pending.
    // Those rows carry no work — nothing ever claims, retries or acks them
    // again — yet they sat in the claim query's table for the full 90d.
    //
    // `retention.onlyWhen` scopes the SHORT window to the terminal-FAILURE
    // statuses, the same shape `sys_job_queue`, `sys_automation_run` and
    // `sys_upload_session` already declare. `success` is deliberately NOT in
    // the scope: the ruling keeps delivery history at the table window.
    //
    // ⚠️ The 7d scope does not REPLACE the table's bound, it sits under it —
    // `retention` is a single block, so scoping it would have left every
    // non-terminal row (`pending`, `in_flight`, `success`) with no age bound
    // at all, unbounding the larger half of this table's growth on the very
    // card that exists to bound it. The `ttl` leg restates the 90d window the
    // object has always declared, on the same `created_at` clock `retention`
    // reaps by, so non-terminal rows keep exactly today's behaviour. Both legs
    // run: `LifecycleService.reapObject` takes `ttl` and `retention` in
    // independent `if`s, not an either/or.
    //
    // ⛔ The `$in` list is a third copy of a vocabulary the WRITERS own
    // (`SqlNotificationOutbox.ack` / `MemoryNotificationOutbox.ack`), so it
    // must be widened in the same change as a writer — the `sys_automation_run`
    // lesson: a widened writer against a narrow sweep scope means the new
    // status is simply never aged out, silently, forever. Today those two are
    // the only terminal-failure statuses either ack path can produce.
    // `failed` is a legal member of the `status` field below but NO writer of
    // THIS object ever sets it (it is `sys_http_delivery`'s terminal status),
    // so naming it here would scope the sweep on a value that cannot occur.
    lifecycle: {
        class: 'telemetry',
        // The table window — every row, same 90d as sys_notification.
        ttl: { field: 'created_at', expireAfter: '90d' },
        // The terminal-failure window — rows that will never carry work again.
        retention: {
            maxAge: '7d',
            onlyWhen: { status: { $in: ['dead', 'suppressed'] } },
        },
    },
    // ADR-0030 Layer 4 — the reference lives in the docblock above, not in the copy.
    description:
        'Who each notification was sent to, through which channel, and whether sending succeeded. ' +
        'Written by the system, view only.',
    // [ADR-0079] The record title is `display_title`, a text formula. With no
    // pointer declared, the registry's designate-only pass stamped
    // `nameField: 'id'` (the first title-eligible field), so a renderer
    // honouring ADR-0079's order (an explicit `nameField` wins over
    // `titleFormat`) drew the raw id as the record page's H1. The retired
    // `titleFormat` template beside it is gone (refused at save and by
    // `os validate`); the formula names the recipient as a PERSON where that
    // template named the raw recipient, so the two no longer read the same text
    // (`../delivery-recipient-user.integration.test.ts`).
    displayNameField: 'display_title',
    nameField: 'display_title', // [ADR-0079] canonical primary-title pointer (mirrors deprecated displayNameField)
    highlightFields: ['title', 'notification_id', 'recipient_user_id', 'recipient_address', 'channel', 'status', 'attempts'],

    // [#39439 item 5] What Setup → Audit & Data → Delivery Log opens
    // (`nav_notifications`, `@objectstack/platform-objects`): one row per send,
    // naming who it was for (the person, and the address it went to), the
    // channel, which notification it was (its title: several notifications can
    // share one topic), the outcome and when — what "did the approver get the email?"
    // asks, and what the notification EVENT (`sys_notification`) cannot say. The
    // shape of Setup's other delivery log, `sys_http_delivery`'s `recent`:
    // `error` beside the status, because a `pending` row waiting for its retry
    // carries the last attempt's error too.
    listViews: {
        recent: {
            type: 'grid',
            name: 'recent',
            label: 'Recent',
            data: { provider: 'object', object: 'sys_notification_delivery' },
            columns: ['title', 'recipient_user_id', 'recipient_address', 'channel', 'status', 'topic', 'attempts', 'error', 'created_at'],
            sort: [{ field: 'created_at', order: 'desc' }],
            pagination: { pageSize: 50 },
            emptyState: {
                title: 'No deliveries',
                message:
                    'Each notification adds a row for every person and channel it is sent to. ' +
                    'Come here when someone says a notification did not arrive.',
            },
        },
    },

    fields: {
        id: Field.text({ label: 'Delivery ID', required: true, readonly: true }),

        // [ADR-0079] The record title (`nameField` above). A formula is computed
        // on read and has no stored column. It names the recipient as a PERSON
        // where the recipient is a user, one hop through `recipient_user_id`:
        // the user's `name`, or their `email` where the name is blank. An
        // address recipient (an empty `recipient_user_id`) reads as the address
        // itself, `recipient_id`. `channel` and `recipient_id` are both
        // required, so the address leg needs no null guard.
        //
        // `recipient_user_id` is read only through the hop and `recipient_id`
        // only bare: one formula may not read a field both ways
        // (`traversal-bare-and-traversed`). A reference the read cannot resolve
        // (a user this reader may not read) leaves the whole title null, as on
        // `sys_notification_preference`; it never falls back to the raw id,
        // which would read as an address.
        display_title: Field.formula({
            label: 'Title',
            returnType: 'text',
            expression: F`record.channel + ' → ' + (isBlank(trim(record.recipient_user_id.?name.orValue(''))) ? record.recipient_user_id.?email.orValue(record.recipient_id) : record.recipient_user_id.?name.orValue(''))`,
            description: 'Record title: the delivery channel and the person it is for, or the address when the recipient is not a user (computed on read)',
        }),

        notification_id: Field.text({
            label: 'Notification Event',
            required: true,
            searchable: true,
            // [commit e4902d2b9] Referenced-column bound (route A, ruling 2026-08-24): FK to
            // `sys_notification.id`, whose physical column is the id column
            // driver-sql creates — `table.string('id').primary()`, knex's
            // varchar(255), spelled `DEFAULT_STRING_VARCHAR_CHARS`. 255 by
            // transitivity from the id itself, the same sourcing the
            // plugin-audit record-id pins assert by value.
            maxLength: 255,
            description: 'The notification this delivery sends.',
        }),
        // The address the delivery is sent to — a `sys_user` id, or an email
        // address or phone number kept verbatim — and part of the dedup key.
        // NOT a `sys_user` reference: `RecipientResolver` keeps an email no user
        // holds verbatim, and the email and SMS channels send to an email-shaped
        // or phone-shaped recipient directly. The outbox writes under the system
        // context, which skips the engine's reference check, so a lookup here
        // would store every such address as a dangling reference. The person,
        // where there is one, is `recipient_user_id` below.
        recipient_id: Field.text({
            label: 'Recipient',
            required: true,
            searchable: true,
            description: 'The address the delivery is sent to: a user id, or an email address or phone number kept as given.',
            // [commit e4902d2b9] Referenced-column bound (route A, ruling 2026-08-24): a resolved
            // recipient is a `sys_user.id` (physical varchar(255), as above)
            // or an email-shaped value `RecipientResolver.resolveOne()` keeps
            // verbatim (commit 44738f7af) — RFC 5321 caps an address at 254 octets and
            // `sys_user.email` stores one in a string-family varchar(255)
            // column. 255 admits both producers.
            maxLength: 255,
        }),
        // [#25194] The person `recipient_id` addresses, when it is a user's
        // id: stamped at enqueue by `MessagingService.enqueueDeliveries` from
        // one `sys_user` read per emit, and left empty for an address no user
        // holds. It exists for the record title (`display_title` above) and
        // is never read to route a delivery — the channels resolve
        // `recipient_id` themselves.
        //
        // `set_null` (the lookup default) on purpose: the delivery is history
        // and outlives the user, and an emptied reference titles the row by
        // `recipient_id` again. No `maxLength`: a reference holds the
        // referenced row's id, whose width is the parent's id column.
        recipient_user_id: Field.lookup('sys_user', {
            label: 'Recipient User',
            required: false,
            description: 'The user the delivery is for. Empty when the recipient is an email address or phone number no user holds.',
        }),
        // The address on the screen: `recipient_id` where it is one, empty where
        // it is a user's id, since `recipient_user_id` then names the person
        // beside it (objectstack#45396). Computed on read, no stored column.
        recipient_address: Field.formula({
            label: 'Recipient Address',
            returnType: 'text',
            expression: F`isBlank(record.recipient_user_id) ? record.recipient_id : null`,
            description: 'The email address or phone number the delivery is sent to. Empty when the recipient is a user (computed on read).',
        }),
        channel: Field.text({
            label: 'Channel',
            required: true,
            // [commit e4902d2b9] Machine channel-id vocabulary (route A, ruling 2026-08-24): values
            // are the `MessagingChannel.id`s the service fans out to —
            // `registerChannel` registers `inbox` / `email` / `sms` today, and
            // the spec's `NotificationChannelSchema` widest member is
            // `webhook` (7 chars). 64 follows the landed machine-vocabulary
            // precedent (sys_session.revoke_reason, maxLength: 64; adopted by
            // sys_device_code.status), so a future channel id is never refused
            // by the column.
            maxLength: 64,
            // Drawn as the channel's name in the reader's language.
            widget: 'notification-channel',
        }),
        topic: Field.text({ label: 'Topic', searchable: true,
            // Drawn as the topic's name in the reader's language; the stored
            // topic stays what a filter and a search take.
            widget: 'notification-topic',
        }),

        // P3b-2 digest: when the recipient's preference batches this channel
        // (`digest: daily|weekly`), the row enqueues deferred to the next window
        // and carries `${recipient}|${channel}|${window}` here. The dispatcher's
        // digest pass collapses all same-key rows into ONE rendered message at
        // window time. Null ⇒ an ordinary (immediate / quiet-hours) delivery.
        digest_key: Field.text({ label: 'Digest Key', searchable: true,
            // [commit e4902d2b9] Derived bound (route A, ruling 2026-08-24): the one producer is
            // `enqueueDeliveries`' `${recipient}|${channel}|${digest.window}`
            // — recipient ≤ 255 (recipient_id above) + '|' + channel ≤ 64
            // (channel above) + '|' + window ≤ 10 (`digestDeferral` emits a
            // local ISO date, YYYY-MM-DD, for both cadences). 255+1+64+1+10.
            maxLength: 331,
            description: 'recipient|channel|window grouping key for batched (digest) deliveries; null for normal sends.' }),

        // The snapshot's title, which the channel is handed: the notification's
        // own, or its topic when it was sent without one. Computed on read, so a
        // row stored before this field shows it too, and field-level security
        // withholds it wherever it withholds `payload`. Not `display_title`,
        // which names the send (channel and person), not the notification.
        title: Field.formula({
            label: 'Notification Title',
            returnType: 'text',
            expression: F`record.payload != null && has(record.payload.title) && record.payload.title != null && string(record.payload.title) != '' ? string(record.payload.title) : record.topic`,
            description: 'The title the notification was sent with, or its topic when it was sent without one.',
        }),

        payload: Field.json({
            label: 'Payload',
            description: 'Snapshot of the rendered notification content for dispatch.',
        }),

        status: Field.select([
            { label: 'pending', value: 'pending', color: 'yellow' },
            'in_flight',
            'success',
            { label: 'failed', value: 'failed', color: 'red' },
            'dead',
            'suppressed',
        ], {
            label: 'Status',
            required: true,
            defaultValue: 'pending',
        }),

        attempts: Field.number({ label: 'Attempts', defaultValue: 0 }),
        partition_key: Field.number({ label: 'Partition Key', defaultValue: 0 }),

        claimed_by: Field.text({ label: 'Claimed By', description: 'ID of the server node that is sending this delivery now. Empty at all other times.' }),
        claimed_at: Field.number({ label: 'Claimed At (ms)' }),
        next_attempt_at: Field.number({ label: 'Next Attempt At (ms)' }),
        last_attempted_at: Field.number({ label: 'Last Attempted At (ms)' }),
        error: Field.textarea({ label: 'Error' }),

        // The record-change chain this delivery was enqueued in, as
        // `sys_http_delivery.record_change_chain` keeps it for an HTTP call.
        record_change_chain: Field.json({
            label: 'Record Change Chain',
            required: false,
            hidden: true,
            description:
                'How many record-change flow runs led to this delivery, and the newest of them. '
                + 'Empty when no such run did.',
        }),

        // Builtin audit columns: the SQL driver provisions `created_at` /
        // `updated_at` as native TIMESTAMP columns (Postgres/MySQL), so they are
        // declared `datetime` and written as `Date`s — a bare epoch-ms number is
        // rejected by a real timestamp column. See SqlNotificationOutbox.
        created_at: Field.datetime({ label: 'Created At', readonly: true }),
        updated_at: Field.datetime({ label: 'Updated At' }),
    },

    indexes: [
        // Dedup: one delivery per (event, recipient, channel).
        { fields: ['notification_id', 'recipient_id', 'channel'], unique: 'global' },
        // The hot claim query.
        { fields: ['status', 'partition_key', 'next_attempt_at'] },
        // Stale-in_flight reaper.
        { fields: ['status', 'claimed_at'] },
        { fields: ['notification_id'] },
        // P3b-2: the digest collapse pass — claim due batched rows by group.
        { fields: ['digest_key', 'status', 'next_attempt_at'] },
    ],

    enable: {
        // [ADR-0103] Engine-owned delivery outbox: written only by the messaging
        // service (context-less raw-engine writes), never via the data API.
        apiMethods: ['get', 'list'],
    },
});
