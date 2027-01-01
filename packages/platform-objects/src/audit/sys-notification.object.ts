// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { ObjectSchema, Field } from '@objectstack/spec/data';
import { F } from '@objectstack/spec';

/**
 * sys_notification — Notification Event (ADR-0030 Layer 2)
 *
 * **Re-modeled (ADR-0030)**: this object was previously a per-user inbox. It is
 * now the platform's notification **event** — one row per `emit()`, the single
 * ingress through which every producer (the flow `notify` node, collaboration
 * `@mention`, record assignment, system alerts) publishes. It carries no
 * recipient and no read-state: those live downstream in the delivery
 * materialization (`sys_inbox_message`) and the receipt
 * (`sys_notification_receipt`).
 *
 * Layering (ADR-0012 / ADR-0030):
 *   L2 event       → this object (`topic` / `payload` / `dedup_key` / `severity`)
 *   L4 delivery    → `sys_notification_delivery` (outbox; P1)
 *   L5 materialize → `sys_inbox_message` (in-app), email/push/… per channel
 *   L5 receipt     → `sys_notification_receipt` (read/clicked/dismissed)
 *
 * Writers: `NotificationService.emit()` only — **no producer writes this row
 * directly** (single-ingress rule). Readers: the delivery pipeline; the admin
 * notification-event log. The Console bell reads `sys_inbox_message`, not this.
 *
 * @namespace sys
 */
export const SysNotification = ObjectSchema.create({
  name: 'sys_notification',
  label: 'Notification Event',
  pluralLabel: 'Notification Events',
  icon: 'bell',
  color: 'pink',
  isSystem: true,
  managedBy: 'engine-owned',
  // ADR-0057: one 90d window across the whole notification pipeline
  // (event → delivery → receipt/inbox), enforced by the LifecycleService
  // (the retired NotificationRetention sweeper kept the same default).
  lifecycle: {
    class: 'telemetry',
    retention: { maxAge: '90d' },
  },
  // Admin-facing copy. The design reference (one row per `emit()`, the
  // ADR-0030 Layer 2 ingress) lives in the docblock above.
  description:
    'Every notification the system sent, one row per event. ' +
    'See Delivery Log for who each one went to and whether sending succeeded.',
  displayNameField: 'topic',
  nameField: 'topic', // [ADR-0079] canonical primary-title pointer (mirrors deprecated displayNameField)
  highlightFields: ['title', 'topic', 'severity', 'source_object', 'created_at'],

  listViews: {
    recent: {
      type: 'grid',
      name: 'recent',
      label: 'Recent',
      data: { provider: 'object', object: 'sys_notification' },
      columns: ['title', 'topic', 'severity', 'actor_id', 'source_object', 'created_at'],
      sort: [{ field: 'created_at', order: 'desc' }],
      pagination: { pageSize: 50 },
      emptyState: {
        title: 'No events',
        message:
          'Each notification the system sends gets a row here. ' +
          'To tell everyone about something such as planned downtime, use Send In-App Message.',
      },
    },
    by_topic: {
      type: 'grid',
      name: 'by_topic',
      label: 'By Topic',
      data: { provider: 'object', object: 'sys_notification' },
      columns: ['title', 'topic', 'severity', 'source_object', 'source_id', 'created_at'],
      sort: [{ field: 'created_at', order: 'desc' }],
      pagination: { pageSize: 100 },
      grouping: { fields: [{ field: 'topic', order: 'asc', collapsed: false }] },
    },
  },

  // [#32445, ruling 6810324463 letter A, PR 2] The Setup action an
  // organization administrator sends an in-app message with: to everyone in
  // their current organization, or to the members they pick. It sits on this
  // list (Setup → Diagnostics → Notification Events) because every message it
  // sends is one of these events: the door it calls emits through the single
  // ingress, never writes a row here itself.
  //
  // The door is `@objectstack/service-messaging`'s
  // `POST /api/v1/messaging/in-app-messages` (`in-app-message-routes.ts`),
  // which judges everything: the capability below in the caller's current
  // organization, the organization itself, each picked recipient's
  // membership of it, and the form. `requiredPermissions` is that door's own
  // capability (`IN_APP_MESSAGE_CAPABILITY`), so the action is listed to
  // exactly the callers the door admits — organization administrators and the
  // platform administrator hold it, a plain member does not — and the action
  // doors refuse anyone else before forwarding (ADR-0066 D4). The pair is
  // pinned by service-messaging's `in-app-message-action.test.ts`.
  //
  // The form is the door's closed body set, one param per key, so the dialog
  // draws exactly what the door reads. Either `everyone` or `recipients`, not
  // both: a param's visibility cannot read a sibling param, so the door is
  // where "exactly one" is judged, and its refusal names the fix.
  actions: [
    {
      name: 'send_in_app_message',
      label: 'Send In-App Message',
      description:
        'Send a message to everyone in your organization, or to the members you pick. It appears in each recipient’s notifications.',
      icon: 'send',
      variant: 'primary',
      locations: ['list'],
      type: 'api',
      target: '/api/v1/messaging/in-app-messages',
      requiredPermissions: ['setup.write'],
      // `recipients` is how many people the message went to, as the door counts them.
      successMessage: 'Message sent. Recipients: {{ result.recipients }}',
      refreshAfter: true,
      params: [
        {
          name: 'everyone',
          label: 'Everyone in this organization',
          type: 'boolean',
          helpText: 'Send to every member of your current organization. Leave it off to pick the recipients below.',
        },
        {
          name: 'recipients',
          label: 'Recipients',
          type: 'user',
          multiple: true,
          helpText: 'The members of your organization to send to, when the message is not for everyone.',
        },
        { name: 'title', label: 'Title', type: 'text', required: true, helpText: 'The line each recipient sees in their notifications.' },
        { name: 'body', label: 'Message', type: 'textarea', required: true },
        // Field-backed: the severity options are this object's own field's.
        { field: 'severity', defaultValue: 'info' },
        {
          name: 'link',
          label: 'Link',
          type: 'url',
          helpText: 'Optional. A page in this app (starting with /) or a web address the message opens.',
        },
      ],
      // Exposed, and an agent's call waits for a person to confirm it: the
      // action is neither a delete nor `danger`, so the bridge's default would
      // let an agent holding an administrator's credentials message the whole
      // organization unasked.
      ai: {
        exposed: true,
        description:
          'Send an in-app message (params: title, body, optional severity info|warning|critical and link) to everyone in the current organization (everyone: true) or to picked members (recipients: user ids), not both. Organization administrators only; each recipient must be a member of the current organization. Ask the human to confirm before calling.',
        requiresConfirmation: true,
      },
    },
  ],

  fields: {
    id: Field.text({
      label: 'Notification ID',
      required: true,
      readonly: true,
      group: 'System',
    }),

    // ── Event identity ───────────────────────────────────────────
    topic: Field.text({
      label: 'Topic',
      required: true,
      maxLength: 200,
      searchable: true,
      description: 'Notification topic, e.g. task.assigned, collab.mention',
      group: 'Event',
      // Drawn as the topic's name in the reader's language; the stored topic
      // stays what a filter and a search take.
      widget: 'notification-topic',
    }),

    // What tells one event from another where several share a topic (every
    // flow step that names none sends under `notify`). `payload.title` read as
    // `MessagingService.emit` reads it: as text, and the topic when it is blank.
    // Computed on read, so a row stored before this field shows it too, and
    // field-level security withholds it wherever it withholds `payload`.
    title: Field.formula({
      label: 'Title',
      returnType: 'text',
      expression: F`record.payload != null && has(record.payload.title) && record.payload.title != null && string(record.payload.title) != '' ? string(record.payload.title) : record.topic`,
      description: 'The title the notification was sent with, or its topic when it was sent without one.',
      group: 'Event',
    }),

    payload: Field.json({
      label: 'Payload',
      required: false,
      description: 'Template inputs carried to channels (title/body/url/actor/source/…)',
      group: 'Event',
    }),

    // Option labels are what the list, the detail and a group header read
    // (#27855); the stored values stay the lowercase codes the emitters write.
    severity: Field.select({
      options: [
        { label: 'Info', value: 'info', color: 'blue' },
        { label: 'Warning', value: 'warning', color: 'yellow' },
        { label: 'Critical', value: 'critical', color: 'red' },
      ],
      label: 'Severity',
      required: false,
      defaultValue: 'info',
      description: 'Severity hint for rendering / filtering',
      group: 'Event',
    }),

    // [#17732] Channels fan-out did not even attempt, and why.
    //
    // A channel the tenant cannot send on (no transport configured) used to get
    // one `sys_notification_delivery` row per recipient that dead-lettered on
    // its first attempt. Fan-out now asks the channel first
    // (`MessagingChannel.isAvailable`) and writes no delivery row at all; the
    // fact is recorded HERE instead, so the suppression stays auditable at the
    // event level rather than disappearing.
    //
    // Value: `[{ channel, reason }]`, NULL when nothing was suppressed (the
    // overwhelmingly common path). JSON rather than a `select` because one
    // event fans out to several channels and each carries its OWN reason — a
    // scalar column would have to drop either the channel or the reason.
    //
    // `reason` is a CLOSED set: `transport_not_configured`, which the help says
    // in words. `packages/platform-objects` is a lower layer than
    // service-messaging and cannot import its `CHANNEL_UNAVAILABLE_REASONS`, so
    // the words are held to that set by an executable assertion in
    // `packages/services/service-messaging/src/channel-availability.test.ts`
    // — ⛔ a comment is not what keeps them in step.
    suppressed_channels: Field.json({
      label: 'Suppressed Channels',
      required: false,
      description:
        'Channels this notification was not sent through, as JSON, each with its reason. The one reason ' +
        'today is that sending through the channel is not set up.',
      group: 'Event',
    }),

    dedup_key: Field.text({
      label: 'Dedup Key',
      required: false,
      maxLength: 255,
      description: 'Idempotency key within a topic window; a repeat emit is a no-op',
      group: 'Event',
    }),

    // ── Source linkage ───────────────────────────────────────────
    source_object: Field.text({
      label: 'Source Object',
      required: false,
      maxLength: 100,
      // Drawn as the object's label rather than its api name (#27855), the
      // `object-ref` face the sharing rules use; the stored value is still the
      // object name, and nothing writes this field but NotificationService.
      widget: 'object-ref',
      description: 'Object name of the related record (e.g. lead, opportunity)',
      group: 'Source',
    }),

    source_id: Field.text({
      label: 'Source Record',
      required: false,
      maxLength: 100,
      description: 'ID of the related record. Its object is the one named in Source Object.',
      group: 'Source',
    }),

    actor_id: Field.lookup('sys_user', {
      label: 'Actor',
      required: false,
      description: 'User who caused the event (mentioner, assigner)',
      group: 'Source',
    }),

    // ── Lifecycle ────────────────────────────────────────────────
    created_at: Field.datetime({
      label: 'Created At',
      required: true,
      defaultValue: 'NOW()',
      readonly: true,
      group: 'System',
    }),
  },

  indexes: [
    { fields: ['topic', 'created_at'] },
    // Idempotency spine (ADR-0030). UNIQUE so `emit()` dedup is race-safe: a
    // concurrent emit with the same dedup_key loses the insert and converges to
    // the winner (mirrors the delivery outbox). SQL treats NULLs as distinct, so
    // the (common) events with no dedup_key are unconstrained.
    { fields: ['dedup_key'], unique: 'global' },
    { fields: ['source_object', 'source_id'] },
  ],

  enable: {
    // [ADR-0103] Engine-owned: emitted only by NotificationService (single
    // ingress, SYSTEM_CTX), never the generic data API. Reads stay open.
    apiMethods: ['get', 'list'],
  },
});
