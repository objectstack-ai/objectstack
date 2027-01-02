<!-- GENERATED — DO NOT EDIT BY HAND. -->
<!-- Regenerate: node scripts/tenant-audit-census.mjs --write -->

# `plugins/plugin-sharing` — tenant-audit census shard (generated)

The write call sites in `packages/plugins/plugin-sharing/`, as `scripts/tenant-audit-census.mjs`
derives them from the tree: one section per source file, one row per distinct
verb · object · tenancy · tenant context. No count of them is committed anywhere;
`node scripts/check-tenant-audit-census.mjs` prints the census totals. The
method is in [the ledger index](../../2026-08-tenant-audit-write-call-sites.counts.md). ⛔ Never hand-patch
a row here — fix the code, or the census, and regenerate.

## Every kind of write, by source file

### `packages/plugins/plugin-sharing/src/backfill-sys-record-share-organizations.ts`

- `update` · `sys_record_share` · enabled · elevated

### `packages/plugins/plugin-sharing/src/business-unit-member-write-rules.ts`

- `update` · `sys_business_unit_member` · enabled · context, elevation undecidable

### `packages/plugins/plugin-sharing/src/declared-rule-backfill.ts`

- `delete` · `sys_sharing_rule_backfill` · enabled · elevated
- `insert` · `sys_sharing_rule_backfill` · enabled · elevated
- `update` · `sys_sharing_rule_backfill` · enabled · elevated

### `packages/plugins/plugin-sharing/src/delete-in-parts.ts`

- `delete` · `object` · undecidable · elevated

### `packages/plugins/plugin-sharing/src/passed-date-recompute.ts`

- `insert` · `sys_lifecycle_state` · enabled · elevated
- `update` · `sys_lifecycle_state` · enabled · elevated

### `packages/plugins/plugin-sharing/src/primary-bu-projection.ts`

- `update` · `sys_user` · enabled · elevated

### `packages/plugins/plugin-sharing/src/record-orphan-cleanup.ts`

- `delete` · `table` · undecidable · options unreadable · in `deleteRowsByIds`

### `packages/plugins/plugin-sharing/src/repeated-manual-grants.ts`

- `delete` · `sys_record_share` · enabled · elevated

### `packages/plugins/plugin-sharing/src/rule-pass-progress.ts`

- `delete` · `sys_sharing_rule_pass` · enabled · elevated
- `insert` · `sys_sharing_rule_pass` · enabled · elevated
- `update` · `sys_sharing_rule_pass` · enabled · elevated

### `packages/plugins/plugin-sharing/src/share-link-service.ts`

- `insert` · `sys_share_link` · enabled · elevated
- `update` · `sys_share_link` · enabled · elevated

### `packages/plugins/plugin-sharing/src/sharing-plugin.ts`

- `update` · `object` · undecidable · elevated

### `packages/plugins/plugin-sharing/src/sharing-rule-service.ts`

- `update` · `sys_record_share` · enabled · elevated
- `delete` · `sys_sharing_rule` · enabled · options unreadable · in `SharingRuleService.deleteRule`
- `insert` · `sys_sharing_rule` · enabled · elevated
- `update` · `sys_sharing_rule` · enabled · elevated

### `packages/plugins/plugin-sharing/src/sharing-service.ts`

- `delete` · `sys_record_share` · enabled · elevated
- `insert` · `sys_record_share` · enabled · elevated
- `update` · `sys_record_share` · enabled · elevated

### `packages/plugins/plugin-sharing/src/stored-declaration-package-backfill.ts`

- `update` · `object` · undecidable · elevated
