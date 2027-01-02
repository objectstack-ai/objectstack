<!-- GENERATED — DO NOT EDIT BY HAND. -->
<!-- Regenerate: node scripts/tenant-audit-census.mjs --write -->

# `services/service-mailbox` — tenant-audit census shard (generated)

The write call sites in `packages/services/service-mailbox/`, as `scripts/tenant-audit-census.mjs`
derives them from the tree: one section per source file, one row per distinct
verb · object · tenancy · tenant context. No count of them is committed anywhere;
`node scripts/check-tenant-audit-census.mjs` prints the census totals. The
method is in [the ledger index](../../2026-08-tenant-audit-write-call-sites.counts.md). ⛔ Never hand-patch
a row here — fix the code, or the census, and regenerate.

## Every kind of write, by source file

### `packages/services/service-mailbox/src/ingest/mail-ingest-service.ts`

- `insert` · `MAIL_ASSOCIATION_OBJECT` · undecidable · elevated
- `insert` · `MAIL_MESSAGE_OBJECT` · undecidable · elevated
- `update` · `MAIL_MESSAGE_OBJECT` · undecidable · elevated

### `packages/services/service-mailbox/src/sync/mailbox-sync-service.ts`

- `update` · `MAILBOX_OBJECT` · undecidable · elevated
