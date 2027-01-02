<!-- GENERATED — DO NOT EDIT BY HAND. -->
<!-- Regenerate: node scripts/tenant-audit-census.mjs --write -->

# `plugins/plugin-audit` — tenant-audit census shard (generated)

The write call sites in `packages/plugins/plugin-audit/`, as `scripts/tenant-audit-census.mjs`
derives them from the tree: one section per source file, one row per distinct
verb · object · tenancy · tenant context. No count of them is committed anywhere;
`node scripts/check-tenant-audit-census.mjs` prints the census totals. The
method is in [the ledger index](../../2026-08-tenant-audit-write-call-sites.counts.md). ⛔ Never hand-patch
a row here — fix the code, or the census, and regenerate.

## Every kind of write, by source file

### `packages/plugins/plugin-audit/src/action-invocation-audit.ts`

- `insert` · `sys_audit_log` · enabled · elevated

### `packages/plugins/plugin-audit/src/activity-changed-fields-backfill.ts`

- `update` · `sys_activity` · enabled · elevated

### `packages/plugins/plugin-audit/src/app-activity-door.ts`

- `insert` · `sys_activity` · enabled · options unreadable · in `appendAppActivity`

### `packages/plugins/plugin-audit/src/audit-seal/amendment-writer.ts`

- `insert` · `AUDIT_AMENDMENT_OBJECT` · undecidable · elevated

### `packages/plugins/plugin-audit/src/audit-seal/expiry.ts`

- `insert` · `AUDIT_AMENDMENT_OBJECT` · undecidable · elevated

### `packages/plugins/plugin-audit/src/audit-seal/sealer.ts`

- `insert` · `AUDIT_CHECKPOINT_OBJECT` · undecidable · elevated

### `packages/plugins/plugin-audit/src/audit-seal/signer.ts`

- `insert` · `AUDIT_SIGNING_KEY_OBJECT` · undecidable · elevated
- `delete` · `sys_secret` · enabled · options unreadable · in `dropAuditSealSecret`

### `packages/plugins/plugin-audit/src/audit-signing-key-audit.ts`

- `insert` · `sys_audit_log` · enabled · elevated

### `packages/plugins/plugin-audit/src/auth-event-audit.ts`

- `insert` · `sys_audit_log` · enabled · options unreadable · in `persistAuthEventAuditRow`

### `packages/plugins/plugin-audit/src/comment-parent-pair-backfill.ts`

- `update` · `sys_comment` · enabled · elevated

### `packages/plugins/plugin-audit/src/comment-participants.ts`

- `update` · `sys_comment` · enabled · context, elevation undecidable

### `packages/plugins/plugin-audit/src/comment-resolution.ts`

- `update` · `sys_comment` · enabled · elevated

### `packages/plugins/plugin-audit/src/comment-routes.ts`

- `update` · `sys_comment` · enabled · elevated

### `packages/plugins/plugin-audit/src/credential-use-audit.ts`

- `insert` · `sys_audit_log` · enabled · elevated

### `packages/plugins/plugin-audit/src/data-export-audit.ts`

- `insert` · `sys_audit_log` · enabled · elevated

### `packages/plugins/plugin-audit/src/dataset-query-audit.ts`

- `insert` · `sys_audit_log` · enabled · elevated

### `packages/plugins/plugin-audit/src/file-download-audit.ts`

- `insert` · `sys_audit_log` · enabled · elevated

### `packages/plugins/plugin-audit/src/mail-log-body-migration.ts`

- `update` · `object` · undecidable · elevated
- `update` · `object` · undecidable · options unreadable · in `write`

### `packages/plugins/plugin-audit/src/package-lifecycle-audit.ts`

- `insert` · `sys_audit_log` · enabled · elevated

### `packages/plugins/plugin-audit/src/read-audit.ts`

- `insert` · `sys_audit_log` · enabled · options unreadable · in `persistReadAuditRows`

### `packages/plugins/plugin-audit/src/recycle-bin-removal-audit.ts`

- `insert` · `sys_audit_log` · enabled · elevated

### `packages/plugins/plugin-audit/src/restore-audit.ts`

- `insert` · `sys_audit_log` · enabled · elevated

### `packages/plugins/plugin-audit/src/scim-refusal-audit.ts`

- `insert` · `sys_audit_log` · enabled · elevated

### `packages/plugins/plugin-audit/src/stored-metadata-body-migration.ts`

- `update` · `object` · undecidable · elevated

### `packages/plugins/plugin-audit/src/sync-purge-audit.ts`

- `insert` · `sys_audit_log` · enabled · elevated
