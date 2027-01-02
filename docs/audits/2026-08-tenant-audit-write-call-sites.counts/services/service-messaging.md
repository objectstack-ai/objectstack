<!-- GENERATED — DO NOT EDIT BY HAND. -->
<!-- Regenerate: node scripts/tenant-audit-census.mjs --write -->

# `services/service-messaging` — tenant-audit census shard (generated)

The write call sites in `packages/services/service-messaging/`, as `scripts/tenant-audit-census.mjs`
derives them from the tree: one section per source file, one row per distinct
verb · object · tenancy · tenant context. No count of them is committed anywhere;
`node scripts/check-tenant-audit-census.mjs` prints the census totals. The
method is in [the ledger index](../../2026-08-tenant-audit-write-call-sites.counts.md). ⛔ Never hand-patch
a row here — fix the code, or the census, and regenerate.

## Every kind of write, by source file

### `packages/services/service-messaging/src/device-registry.ts`

- `delete` · `sys_user_device` · disabled · options unreadable
- `insert` · `sys_user_device` · disabled · context, elevation undecidable
- `update` · `sys_user_device` · disabled · options unreadable

### `packages/services/service-messaging/src/inbox-channel.ts`

- `insert` · `objectName` · undecidable · context, elevation undecidable
- `insert` · `receiptObject` · undecidable · context, elevation undecidable

### `packages/services/service-messaging/src/messaging-service.ts`

- `insert` · `RECEIPT_OBJECT` · undecidable · context, elevation undecidable
- `update` · `RECEIPT_OBJECT` · undecidable · options unreadable · in `flipToRead`
- `insert` · `sys_notification` · enabled · context, elevation undecidable

### `packages/services/service-messaging/src/preference-digest-conversion.ts`

- `insert` · `DATA_MIGRATION_FLAG_OBJECT` · undecidable · elevated
- `update` · `DATA_MIGRATION_FLAG_OBJECT` · undecidable · elevated
- `update` · `sys_notification_preference` · enabled · elevated

### `packages/services/service-messaging/src/preference-user-conversion.ts`

- `update` · `sys_notification_preference` · enabled · elevated

### `packages/services/service-messaging/src/sql-http-outbox.ts`

- `insert` · `this.objectName` · undecidable · context, elevation undecidable
- `update` · `this.objectName` · undecidable · context, elevation undecidable
- `update` · `this.objectName` · undecidable · options unreadable · in `SqlHttpOutbox.redeliver`

### `packages/services/service-messaging/src/sql-outbox.ts`

- `insert` · `this.objectName` · undecidable · context, elevation undecidable
- `update` · `this.objectName` · undecidable · context, elevation undecidable
- `update` · `this.objectName` · undecidable · options unreadable · in `SqlNotificationOutbox.ack`
