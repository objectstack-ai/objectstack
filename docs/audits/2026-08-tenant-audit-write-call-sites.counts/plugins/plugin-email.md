<!-- GENERATED — DO NOT EDIT BY HAND. -->
<!-- Regenerate: node scripts/tenant-audit-census.mjs --write -->

# `plugins/plugin-email` — tenant-audit census shard (generated)

The write call sites in `packages/plugins/plugin-email/`, as `scripts/tenant-audit-census.mjs`
derives them from the tree: one section per source file, one row per distinct
verb · object · tenancy · tenant context. No count of them is committed anywhere;
`node scripts/check-tenant-audit-census.mjs` prints the census totals. The
method is in [the ledger index](../../2026-08-tenant-audit-write-call-sites.counts.md). ⛔ Never hand-patch
a row here — fix the code, or the census, and regenerate.

## Every kind of write, by source file

### `packages/plugins/plugin-email/src/attachment-reclaim.ts`

- `update` · `object` · undecidable · elevated

### `packages/plugins/plugin-email/src/email-plugin.ts`

- `insert` · `object` · undecidable · elevated
- `update` · `object` · undecidable · elevated

### `packages/plugins/plugin-email/src/stored-template-package-backfill.ts`

- `update` · `sys_email_template` · enabled · elevated
