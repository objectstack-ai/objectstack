<!-- GENERATED — DO NOT EDIT BY HAND. -->
<!-- Regenerate: node scripts/tenant-audit-census.mjs --write -->

# `services/service-automation` — tenant-audit census shard (generated)

The write call sites in `packages/services/service-automation/`, as `scripts/tenant-audit-census.mjs`
derives them from the tree: one section per source file, one row per distinct
verb · object · tenancy · tenant context. No count of them is committed anywhere;
`node scripts/check-tenant-audit-census.mjs` prints the census totals. The
method is in [the ledger index](../../2026-08-tenant-audit-write-call-sites.counts.md). ⛔ Never hand-patch
a row here — fix the code, or the census, and regenerate.

## Every kind of write, by source file

### `packages/services/service-automation/src/builtin/create-record-list.ts`

- `insert` · `this.objectName` · undecidable · options unreadable · in `EngineCalls.one`

### `packages/services/service-automation/src/builtin/crud-nodes.ts`

- `delete` · `objectName` · undecidable · context, elevation undecidable
- `insert` · `objectName` · undecidable · context, elevation undecidable
- `update` · `objectName` · undecidable · context, elevation undecidable

### `packages/services/service-automation/src/connector-connections.ts`

- `delete` · `sys_connector_connection` · enabled · context, elevation undecidable
- `delete` · `sys_connector_connection` · enabled · elevated
- `insert` · `sys_connector_connection` · enabled · context, elevation undecidable
- `update` · `sys_connector_connection` · enabled · context, elevation undecidable

### `packages/services/service-automation/src/connector-credentials.ts`

- `delete` · `sys_connector_credential` · enabled · context, elevation undecidable
- `insert` · `sys_connector_credential` · enabled · context, elevation undecidable
- `update` · `sys_connector_credential` · enabled · context, elevation undecidable
- `update` · `sys_connector_credential` · enabled · elevated

### `packages/services/service-automation/src/flow-credential-channel.ts`

- `insert` · `DATA_MIGRATION_FLAG_OBJECT` · undecidable · elevated
- `delete` · `sys_flow_credential` · enabled · elevated
- `insert` · `sys_flow_credential` · enabled · elevated
- `update` · `sys_flow_credential` · enabled · elevated

### `packages/services/service-automation/src/flow-credential-migration.ts`

- `insert` · `DATA_MIGRATION_FLAG_OBJECT` · undecidable · elevated
- `update` · `DATA_MIGRATION_FLAG_OBJECT` · undecidable · elevated

### `packages/services/service-automation/src/flow-dispatch-key-package-backfill.ts`

- `insert` · `sys_flow_dispatch` · enabled · elevated

### `packages/services/service-automation/src/flow-dispatch-store.ts`

- `insert` · `sys_flow_dispatch` · enabled · elevated
- `update` · `sys_flow_dispatch` · enabled · elevated

### `packages/services/service-automation/src/stored-reference-package-backfill.ts`

- `update` · `object` · undecidable · elevated

### `packages/services/service-automation/src/suspended-run-store.ts`

- `delete` · `sys_automation_run` · enabled · elevated
- `insert` · `sys_automation_run` · enabled · elevated
- `update` · `sys_automation_run` · enabled · elevated

### `packages/services/service-automation/src/suspension-park-if-absent.ts`

- `delete` · `sys_automation_run` · enabled · context, elevation undecidable
- `insert` · `sys_automation_run` · enabled · context, elevation undecidable
- `insert` · `sys_automation_run` · enabled · elevated
- `update` · `sys_automation_run` · enabled · context, elevation undecidable
- `update` · `sys_automation_run` · enabled · elevated

### `packages/services/service-automation/src/sync-run-ledger.ts`

- `insert` · `sys_sync_run` · enabled · elevated
- `update` · `sys_sync_run` · enabled · elevated
