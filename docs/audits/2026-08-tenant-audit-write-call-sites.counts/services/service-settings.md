<!-- GENERATED — DO NOT EDIT BY HAND. -->
<!-- Regenerate: node scripts/tenant-audit-census.mjs --write -->

# `services/service-settings` — tenant-audit census shard (generated)

The write call sites in `packages/services/service-settings/`, as `scripts/tenant-audit-census.mjs`
derives them from the tree: one section per source file, one row per distinct
verb · object · tenancy · tenant context. No count of them is committed anywhere;
`node scripts/check-tenant-audit-census.mjs` prints the census totals. The
method is in [the ledger index](../../2026-08-tenant-audit-write-call-sites.counts.md). ⛔ Never hand-patch
a row here — fix the code, or the census, and regenerate.

## Every kind of write, by source file

### `packages/services/service-settings/src/config-change-audit.ts`

- `insert` · `sys_audit_log` · enabled · context, elevation undecidable

### `packages/services/service-settings/src/localization-currency-record.ts`

- `delete` · `sys_platform_setting` · enabled · context, elevation undecidable

### `packages/services/service-settings/src/settings-service-plugin.ts`

- `insert` · `objectName` · undecidable · options unreadable · in `insert`
- `update` · `objectName` · undecidable · options unreadable · in `update`
- `insert` · `sys_platform_setting_audit` · enabled · elevated
- `delete` · `sys_secret` · enabled · elevated
- `insert` · `sys_secret` · enabled · elevated
- `update` · `sys_secret` · enabled · elevated
- `insert` · `sys_setting_audit` · enabled · elevated

### `packages/services/service-settings/src/settings-service.ts`

- `insert` · `object` · undecidable · context, elevation undecidable
- `update` · `object` · undecidable · context, elevation undecidable
- `insert` · `sys_platform_setting` · enabled · context, elevation undecidable
