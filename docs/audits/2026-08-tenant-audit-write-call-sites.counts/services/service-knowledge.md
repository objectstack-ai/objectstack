<!-- GENERATED — DO NOT EDIT BY HAND. -->
<!-- Regenerate: node scripts/tenant-audit-census.mjs --write -->

# `services/service-knowledge` — tenant-audit census shard (generated)

The write call sites in `packages/services/service-knowledge/`, as `scripts/tenant-audit-census.mjs`
derives them from the tree: one section per source file, one row per distinct
verb · object · tenancy · tenant context. No count of them is committed anywhere;
`node scripts/check-tenant-audit-census.mjs` prints the census totals. The
method is in [the ledger index](../../2026-08-tenant-audit-write-call-sites.counts.md). ⛔ Never hand-patch
a row here — fix the code, or the census, and regenerate.

## Every kind of write, by source file

### `packages/services/service-knowledge/src/knowledge-stop-word-add.ts`

- `insert` · `SEARCH_TERM_OBJECT` · undecidable · context, elevation undecidable

### `packages/services/service-knowledge/src/knowledge-sync-state.ts`

- `delete` · `sys_knowledge_sync_state` · enabled · elevated
- `insert` · `sys_knowledge_sync_state` · enabled · elevated
- `update` · `sys_knowledge_sync_state` · enabled · elevated
