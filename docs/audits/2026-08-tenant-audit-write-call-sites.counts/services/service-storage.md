<!-- GENERATED — DO NOT EDIT BY HAND. -->
<!-- Regenerate: node scripts/tenant-audit-census.mjs --write -->

# `services/service-storage` — tenant-audit census shard (generated)

The write call sites in `packages/services/service-storage/`, as `scripts/tenant-audit-census.mjs`
derives them from the tree: one section per source file, one row per distinct
verb · object · tenancy · tenant context. No count of them is committed anywhere;
`node scripts/check-tenant-audit-census.mjs` prints the census totals. The
method is in [the ledger index](../../2026-08-tenant-audit-write-call-sites.counts.md). ⛔ Never hand-patch
a row here — fix the code, or the census, and regenerate.

## Every kind of write, by source file

### `packages/services/service-storage/src/attachment-lifecycle.ts`

- `update` · `sys_file` · enabled · elevated

### `packages/services/service-storage/src/attachment-new-version.ts`

- `delete` · `ATTACHMENT_VERSION_OBJECT` · undecidable · elevated
- `insert` · `ATTACHMENT_VERSION_OBJECT` · undecidable · context, elevation undecidable
- `update` · `sys_attachment` · enabled · context, elevation undecidable

### `packages/services/service-storage/src/attachment-removal-routes.ts`

- `update` · `sys_attachment` · enabled · context, elevation undecidable

### `packages/services/service-storage/src/attachment-version-rows.ts`

- `delete` · `ATTACHMENT_VERSION_OBJECT` · undecidable · context, elevation undecidable

### `packages/services/service-storage/src/backfill-file-references.ts`

- `update` · `object` · undecidable · elevated
- `update` · `object` · undecidable · options unreadable · in `update`
- `insert` · `sys_file` · enabled · context, elevation undecidable

### `packages/services/service-storage/src/backfill-sys-file-organizations.ts`

- `update` · `sys_file` · enabled · context, elevation undecidable

### `packages/services/service-storage/src/backfill-sys-file-public-scope.ts`

- `update` · `sys_file` · enabled · context, elevation undecidable

### `packages/services/service-storage/src/file-attachment-service.ts`

- `delete` · `sys_attachment` · enabled · context, elevation undecidable
- `insert` · `sys_attachment` · enabled · context, elevation undecidable

### `packages/services/service-storage/src/file-reference-lifecycle.ts`

- `insert` · `sys_file` · enabled · context, elevation undecidable
- `update` · `sys_file` · enabled · elevated

### `packages/services/service-storage/src/metadata-store.ts`

- `delete` · `sys_file` · enabled · options unreadable · in `StorageMetadataStore.deleteFile`
- `insert` · `sys_file` · enabled · options unreadable · in `StorageMetadataStore.createFile`
- `update` · `sys_file` · enabled · options unreadable · in `StorageMetadataStore.updateFile`
- `update` · `sys_file` · enabled · options unreadable · in `StorageMetadataStore.updateFileIfUnchanged`
- `delete` · `sys_upload_session` · enabled · options unreadable · in `StorageMetadataStore.deleteSession`
- `insert` · `sys_upload_session` · enabled · options unreadable · in `StorageMetadataStore.createSession`
- `update` · `sys_upload_session` · enabled · options unreadable · in `StorageMetadataStore.updateSession`
- `update` · `sys_upload_session` · enabled · options unreadable · in `StorageMetadataStore.updateSessionProgressIfUnchanged`

### `packages/services/service-storage/src/record-file-access.ts`

- `update` · `state.object` · undecidable · context, elevation undecidable
