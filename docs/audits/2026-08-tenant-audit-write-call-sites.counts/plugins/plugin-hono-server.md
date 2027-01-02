<!-- GENERATED — DO NOT EDIT BY HAND. -->
<!-- Regenerate: node scripts/tenant-audit-census.mjs --write -->

# `plugins/plugin-hono-server` — tenant-audit census shard (generated)

The write call sites in `packages/plugins/plugin-hono-server/`, as `scripts/tenant-audit-census.mjs`
derives them from the tree: one section per source file, one row per distinct
verb · object · tenancy · tenant context. No count of them is committed anywhere;
`node scripts/check-tenant-audit-census.mjs` prints the census totals. The
method is in [the ledger index](../../2026-08-tenant-audit-write-call-sites.counts.md). ⛔ Never hand-patch
a row here — fix the code, or the census, and regenerate.

## Subtractions the census could NOT defend — enforced

Receiver, verb, why, and the declared type it could not place.

### `packages/plugins/plugin-hono-server/src/adapter.ts`

- `this.app` · `delete` · type-not-in-corpus · `Hono`
