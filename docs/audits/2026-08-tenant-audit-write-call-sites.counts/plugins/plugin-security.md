<!-- GENERATED — DO NOT EDIT BY HAND. -->
<!-- Regenerate: node scripts/tenant-audit-census.mjs --write -->

# `plugins/plugin-security` — tenant-audit census shard (generated)

The write call sites in `packages/plugins/plugin-security/`, as `scripts/tenant-audit-census.mjs`
derives them from the tree: one section per source file, one row per distinct
verb · object · tenancy · tenant context. No count of them is committed anywhere;
`node scripts/check-tenant-audit-census.mjs` prints the census totals. The
method is in [the ledger index](../../2026-08-tenant-audit-write-call-sites.counts.md). ⛔ Never hand-patch
a row here — fix the code, or the census, and regenerate.

## Every kind of write, by source file

### `packages/plugins/plugin-security/src/auto-org-admin-grant.ts`

- `delete` · `object` · undecidable · elevated
- `insert` · `object` · undecidable · elevated

### `packages/plugins/plugin-security/src/bootstrap-platform-admin.ts`

- `insert` · `object` · undecidable · elevated

### `packages/plugins/plugin-security/src/claim-seed-ownership.ts`

- `update` · `schema.name` · undecidable · elevated

### `packages/plugins/plugin-security/src/cleanup-package-permissions.ts`

- `delete` · `object` · undecidable · elevated

### `packages/plugins/plugin-security/src/invitation-placement.ts`

- `insert` · `sys_business_unit_member` · enabled · elevated
- `insert` · `sys_user_position` · enabled · elevated

### `packages/plugins/plugin-security/src/position-holder-moves.ts`

- `update` · `sys_user_position` · enabled · elevated

### `packages/plugins/plugin-security/src/position-renamed-holder-carry.ts`

- `update` · `sys_user_position` · enabled · elevated

### `packages/plugins/plugin-security/src/stored-permission-set-package-backfill.ts`

- `update` · `object` · undecidable · elevated

### `packages/plugins/plugin-security/src/suggested-audience-bindings.ts`

- `delete` · `sys_audience_binding_suggestion` · enabled · context, elevation undecidable
- `insert` · `sys_audience_binding_suggestion` · enabled · context, elevation undecidable
- `update` · `sys_audience_binding_suggestion` · enabled · context, elevation undecidable
