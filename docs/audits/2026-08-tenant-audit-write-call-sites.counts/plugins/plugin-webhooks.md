<!-- GENERATED — DO NOT EDIT BY HAND. -->
<!-- Regenerate: node scripts/tenant-audit-census.mjs --write -->

# `plugins/plugin-webhooks` — tenant-audit census shard (generated)

The write call sites in `packages/plugins/plugin-webhooks/`, as `scripts/tenant-audit-census.mjs`
derives them from the tree: one section per source file, one row per distinct
verb · object · tenancy · tenant context. No count of them is committed anywhere;
`node scripts/check-tenant-audit-census.mjs` prints the census totals. The
method is in [the ledger index](../../2026-08-tenant-audit-write-call-sites.counts.md). ⛔ Never hand-patch
a row here — fix the code, or the census, and regenerate.

## Every kind of write, by source file

### `packages/plugins/plugin-webhooks/src/migrate-webhook-secrets.ts`

- `update` · `subscriptionsObject` · undecidable · options unreadable · in `migrateLegacyWebhookSecrets`

### `packages/plugins/plugin-webhooks/src/webhook-save-permission-gate.ts`

- `update` · `WEBHOOK_OBJECT` · undecidable · elevated
