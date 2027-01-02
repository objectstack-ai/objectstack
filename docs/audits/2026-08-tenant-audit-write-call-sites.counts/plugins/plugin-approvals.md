<!-- GENERATED — DO NOT EDIT BY HAND. -->
<!-- Regenerate: node scripts/tenant-audit-census.mjs --write -->

# `plugins/plugin-approvals` — tenant-audit census shard (generated)

The write call sites in `packages/plugins/plugin-approvals/`, as `scripts/tenant-audit-census.mjs`
derives them from the tree: one section per source file, one row per distinct
verb · object · tenancy · tenant context. No count of them is committed anywhere;
`node scripts/check-tenant-audit-census.mjs` prints the census totals. The
method is in [the ledger index](../../2026-08-tenant-audit-write-call-sites.counts.md). ⛔ Never hand-patch
a row here — fix the code, or the census, and regenerate.

## Every kind of write, by source file

### `packages/plugins/plugin-approvals/src/action-slot-backfill.ts`

- `update` · `sys_approval_action` · enabled · elevated

### `packages/plugins/plugin-approvals/src/approval-activity-feed.ts`

- `insert` · `sys_activity` · enabled · elevated

### `packages/plugins/plugin-approvals/src/approval-service.ts`

- `update` · `object` · undecidable · context, elevation undecidable
- `insert` · `sys_approval_action` · enabled · elevated
- `delete` · `sys_approval_approver` · enabled · elevated
- `insert` · `sys_approval_approver` · enabled · elevated
- `insert` · `sys_approval_request` · enabled · elevated
- `update` · `sys_approval_request` · enabled · elevated
- `insert` · `sys_approval_token` · enabled · elevated
- `update` · `sys_approval_token` · enabled · elevated

### `packages/plugins/plugin-approvals/src/approval-service/prior-values-restore.ts`

- `update` · `object` · undecidable · context, elevation undecidable
- `insert` · `sys_approval_action` · enabled · context, elevation undecidable

### `packages/plugins/plugin-approvals/src/approval-service/request-transition.ts`

- `update` · `sys_approval_request` · enabled · context, elevation undecidable

### `packages/plugins/plugin-approvals/src/approval-service/resubmit-mark.ts`

- `update` · `sys_approval_request` · enabled · context, elevation undecidable

### `packages/plugins/plugin-approvals/src/approval-service/stopped-approval.ts`

- `insert` · `sys_approval_action` · enabled · context, elevation undecidable

### `packages/plugins/plugin-approvals/src/backfill-platform-row-organizations.ts`

- `update` · `objectPlan.object` · undecidable · context, elevation undecidable

### `packages/plugins/plugin-approvals/src/display-label-backfill.ts`

- `update` · `sys_approval_action` · enabled · elevated
- `update` · `sys_approval_request` · enabled · elevated

### `packages/plugins/plugin-approvals/src/stored-process-package-backfill.ts`

- `update` · `sys_approval_request` · enabled · elevated
