# ADR-0005: Metadata Customization Overlay (Artifact + sys_metadata Delta)

> **v5.0 update (2026):** Throughout this document, the term *project* has been renamed to *environment* (no aliases; CLI flags, URL paths, schemas, env vars all hard-renamed). See [ADR-0006 v4 — the v5.0 rename and its no-alias decision](./0006-project-environment-split.v4.md#the-v50-rename-and-its-no-alias-decision) for the rationale. The body below is preserved verbatim for historical context.

> **Protocol 18 update (2026-10-12, ADR-0131 C5, #22340):** The per-type overlay opt-in on `MetadataTypeRegistryEntry` is spelled `allowEnvironmentOverlay` from protocol 18 (`packages/spec/src/kernel/metadata-plugin.zod.ts#allowEnvironmentOverlay`). [ADR-0131](./0131-total-organization-ownership-no-null-organization-id.md) D6 retired the per-organization overlay axis, so the key now names the one scope it governs — whether an environment may overlay an item of this type that a managed package ships. The old key `allowOrgOverride` stays on the registry entry schema only as a tombstone that refuses at parse with the new name in its prescription: no second key, no alias, no conversion. The lines below that name `allowOrgOverride` describe the field as it was spelled when they were written and are preserved verbatim.


**Status**: Accepted (2026-05-16) · **Amended** (2026-05-22, see "Amendment: post-ADR-0006 v4 scope") · **Amended** (2026-04-13, branch concept removed — see [ADR-0008 §0](./0008-metadata-repository-and-change-log.md#0-2026-04-13-amendment--drop-project-and-branch-from-metaref)) · **Amended** (2026-08-09, #6825 — the Phase-1 overlay-index migration is deleted; see "Amendment (2026-08-09, #6825): overlay-index delivery after the Phase-1 migration was deleted") · **Amended** (2026-09-04, [ADR-0131](./0131-total-organization-ownership-no-null-organization-id.md) D6 — the per-organization overlay axis is **retired for now**: `sys_metadata` carries no organization column, org-scoped writes of the five tier-A types are refused, and the environment layer is the whole ledger; the environment → code layered resolution and the "no overlay row = the registry" reading are unchanged) · **Amended** (2026-09-30, #20051 ruling 甲 — in "Addendum — 2026-05-16 (c)", which code cites as appendix (c), the persisted document is the **parsed body** once every round-trip key is declared, reversing the verbatim `request.item` save; a stored `view` row's round-trip keys are declared, and the storage switch itself, the ruling's last stage, is in force for `view` since PR #20868 (`9905e61ca2`) — see the amendment notes under that addendum's persisted-document bullet) · **Amended** (2026-09-30, #20051 ruling B — the parsed body a `view` stores is the parsed value of every key its request body carried, not the whole parse output: undeclared keys dropped, schema defaults not materialised, a moved key stored under its canonical spelling; every other type still stores its request body — see the second amendment note under that bullet) · **Amended** (2026-10-12, #22877 ruling A — the overlay uniqueness key gains a fifth part, `bundle_member`: the member of a bundled type, such as an `email_template`'s locale, so two members of one item are two overlay rows; NULL is the canonical member, so every row of a type whose identity is `name` alone is unchanged. In force since `5677add93f` (PR #22954) — see "What delivers overlay uniqueness today") · **Superseded in part by [ADR-0146](./0146-studio-designs-setup-administers-one-editor-per-item-paired-customize-package.md)** (2026-10-31) — the five-type tier: binding principle 5's whitelist-by-type, the 2026-05-22 amendment's render-time tier and addendum (d)'s registry opt-in no longer open a write door; what a customer may override is a declaration in the item's own body, judged against the dependency closure, from the paired `<base>.custom` package or a dependent package that declares it (ADR-0146 D2, D11). The whole-document rule, the `id`-stripping rule and the storage shape stand. · **Superseded in part by [ADR-0168](./0168-a-customer-controls-the-access-an-installed-app-ships-the-customers-value-wins-cell-by-cell.md)** (2026-12-17, card [#41793](https://github.com/objectstack-ai/objectstack/issues/41793)) — the `security` row of the type table: its ❌ stands, and no whole-document overlay of a security type is opened; what it no longer means is that the access an installed app ships cannot be customized by the environment. An installed app's permission set and position are adjusted in place, stored as the cells the customer changed in the app's paired `.custom` package, and every difference an upgrade touches is reported (ADR-0168 D2, D3 and its Consequences, R2).
**Deciders**: ObjectStack Protocol Architects
**Builds on**: [ADR-0003](./0003-package-as-first-class-citizen.md) (Package as first-class citizen), [ADR-0004](./0004-cloud-multi-kernel.md) (Cloud + per-project kernels)
**Amended by**: [ADR-0006 v4](./0006-project-environment-split.v4.md) (drops `sys_project` entirely), [ADR-0008](./0008-metadata-repository-and-change-log.md) (re-expresses overlay as `LayeredRepository`; subsequently drops `project`/`branch` from `MetaRef`), [ADR-0029 D9](./0029-kernel-object-ownership-and-platform-objects-decomposition.md#amendment-2026-08-09-6853-a-tenant-overlay-of-an-object-is-its-own-contributor-layer-not-a-second-own) (for `object` only: the overlay is a registry contributor LAYER over the packaged owner, resolved as `base = overlay ?? own`, instead of a destructive in-place overwrite), [ADR-0131](./0131-total-organization-ownership-no-null-organization-id.md) C5 / D6 (the per-organization overlay axis is retired and the per-type opt-in is spelled `allowEnvironmentOverlay` from protocol 18 — the note at the top of this record)
**Consumers**: `@objectstack/objectql`, `@objectstack/runtime`, `@objectstack/rest`, `apps/studio`, all customer-facing tenants

> **2026-04-13 note** — overlays are keyed exclusively by `organization_id`.
> The `sys_metadata` table's legacy `project_id` / `branch` columns are
> ignored by `SysMetadataRepository` and will be dropped in a future major.

---

## Amendment: post-ADR-0006 v4 scope (2026-05-22)

ADR-0006 v4 **dropped the `sys_project` table** and the dev-workspace
Project concept entirely. As a consequence:

- **`project_id` is no longer an overlay scope key.** The remaining
  scope keys are `organization_id` and (when ADR-0008 M1 lands)
  `branch`. The column physically named `project_id` on `sys_metadata`
  is treated as a legacy alias and will be renamed/dropped in the
  ADR-0008 PR-10 migration.
- All references to `this.projectId` in `packages/metadata-protocol/src/protocol.ts`
  are deprecated. New code must consult `organization_id` (and, in M1,
  the branch ref) only.
- The `(type, name, project_id)` UNIQUE index is superseded by
  `(type, name, organization_id)` (already in place since the
  2026-05-19 hotfix) and will become `(type, name, organization_id, branch)`
  in ADR-0008 M1.
- "Per-project overlay" is no longer a coherent concept — it was a
  Phase-1 transitional model. The supported scopes are
  **platform-global** (no overlay row) and **per-organization**.

### Tenant-customizable type whitelist (shared-DB tenancy invariant)

In **shared-DB multi-tenant** deployments (one physical database, many
`organization_id`s on the same tables), only the metadata types whose
runtime semantics are **render-time** can be overridden per
organization. Anything that influences the **physical schema, persisted
contract, or automation guarantees** must be platform-global.

The authoritative whitelist lives on `MetadataTypeRegistryEntry.allowOrgOverride`
in [`packages/spec/src/kernel/metadata-plugin.zod.ts`](../../packages/spec/src/kernel/metadata-plugin.zod.ts).
The runtime validator (`OVERLAY_ALLOWED_TYPES` in `objectql/src/protocol.ts`)
derives its set from that flag — there is no parallel allowlist
(Prime Directive #8). Current invariants:

| Domain | Type | Per-org override? | Why |
|:---|:---|:---:|:---|
| data | `object`, `field` | ❌ | A per-org overlay would diverge the table schema; shared DB cannot honour that. |
| data | `validation`, `hook` | ❌ | DB-side contracts. Per-org variants must ship as a separate package, not an overlay. (`trigger` retired as a kind — ADR-0088.) |
| automation | `flow`, `workflow`, `approval` | ❌ | Carry execution side-effects (events, jobs, audit). Per-org variants are a deployment, not an overlay. |
| security | `permission`, `profile`, `role` | ❌ | Authorization correctness; overlays would create silent privilege drift. **Superseded in part by [ADR-0168](./0168-a-customer-controls-the-access-an-installed-app-ships-the-customers-value-wins-cell-by-cell.md) (2026-12-17):** the ❌ stands — no whole-document overlay of a security type — and an installed app's permission set and position are adjusted in place, as differences in the app's paired `.custom` package, each one an upgrade touches reported. |
| system | `datasource` | ❌ | Wiring level; changes require code paths, not metadata. (`router`/`function`/`service` retired as kinds — ADR-0088; they are code contributions.) |
| ai | `agent`, `tool`, `skill` | ❌ | Behavioural contracts with model providers; treat like flows. |
| **ui** | **`view`, `dashboard`, `report`** | ✅ | **Pure presentation. Safe per-org override.** |
| ui | `page`, `app`, `action` | ❌ | Conservative default — these bind to routes and side-effects. Promote individually if a concrete need appears. |
| system | `email_template`, `translation` | ✅ / `translation` is global today | Render-time / pure-content. |

Adding a type to the allowlist requires (a) a Zod-validated overlay
schema (`resolveOverlaySchema()` must accept it) and (b) a written
rationale that the overlay is render-only with no DB/automation/security
side-effects. The default for any new metadata type is **`allowOrgOverride: false`**.

Everything below this block reflects the pre-amendment design and is
retained for historical traceability. Where it says `project_id`,
read `organization_id` (or, in built-in metadata contexts, "no scope key").

## Context

Studio ships an in-browser editor for views and dashboards. Customers expect "Save" to persist.
Until today, the runtime did not:

1. `PUT /api/v1/meta/view/<name>` in **project-kernel mode** updated only the in-memory registry and returned `200 { success: true, message: "Saved to memory registry (project kernel — sys_metadata is control-plane only)" }`. The change vanished on restart.
2. `GET /api/v1/meta/view/<name>` skipped `sys_metadata` entirely in project-kernel mode (`packages/metadata-protocol/src/protocol-meta-item-reads.ts#sys_metadata`).
3. `loadMetaFromDb()` returned `{ loaded: 0 }` early in project-kernel mode (`#loadMetaFromDb`), so even if rows existed they would never be hydrated.

Worse, a separate detour — Studio's "Duplicate View" calls `POST /api/v1/data/sys_view` — wrote rows to a **physical projection table** (`sys_view`, 21 flat columns) that has nothing to do with the metadata protocol path. The same applies to `sys_flow`, `sys_agent`, `sys_tool`, `sys_object`. Each of these tables duplicates a Zod schema already defined in `@objectstack/spec` (`ui/view.zod.ts`, `automation/flow.zod.ts`, etc.) and goes out of sync the moment the spec evolves.

Three different things were tangled into one place:

| concern | wrong home | right home |
|---|---|---|
| view edit-form contract | hand-written 21 fields in `sys-view.object.ts` | Zod `ViewSchema` in `@objectstack/spec` |
| out-of-box view storage | "supposed to be" `sys_view` (but was only in-memory) | compiled artifact `dist/objectstack.json` → `SchemaRegistry` |
| customer overlay storage | not implemented (silent loss) | `sys_metadata` row, scoped by `project_id` |

## Decision

**Three layers, three sources of truth. No physical projection tables.**

```
 COMPILE TIME
   defineStack(...) ──bundle──► dist/objectstack.json         (immutable; full metadata)

 BOOT
   artifact ──load──► SchemaRegistry / MetadataService        (in-memory; out-of-box defaults)
   sys_metadata customizations ──load via loadMetaFromDb──► overlay (per project)

 RUNTIME READ   getMetaItem(type, name)
   1. sys_metadata WHERE (type, name, project_id, state='active')         ← overlay (wins)
   2. SchemaRegistry / MetadataService                                    ← artifact default

 RUNTIME WRITE  PUT  /api/v1/meta/{type}/{name}                           ← whitelist: view, dashboard
   - upsert sys_metadata (full JSON in `metadata` column, `scope='project'`)
   - update SchemaRegistry + MetadataService for immediate read
   - history snapshot via sys_metadata trackHistory

 RUNTIME RESET  DELETE /api/v1/meta/{type}/{name}
   - delete sys_metadata row     → next read falls through to artifact
   - registry refresh from MetadataService for immediate effect
```

### Design principles (binding)

1. **One Zod schema per metadata type.** Every metadata type (`view`, `dashboard`, `flow`, `agent`, `tool`, `object`, `report`, `skill`, `rag-pipeline`, `action`, ...) has exactly one definition source: the Zod schema in `@objectstack/spec`. **No mirrored `*.object.ts` is permitted in `packages/platform-objects/src/metadata/`.**
2. **Artifact is immutable at runtime.** Out-of-box defaults always come from the compiled artifact, never written back to.
3. **Customizations are full-JSON deltas, not field-level patches.** Phase 1 stores the entire item document. A finer-grained patch model (RFC 7396, 3-way merge) is out of scope — `MetadataOverlaySchema` in `metadata-customization.zod.ts` already specifies it; we keep that model available for future phases but do **not** implement merge yet.

   ⚠️ **Correction (#13185, 2026-08-29):** the second half of this principle — that a specified patch
   model is "kept available for future phases" — no longer holds. `MetadataOverlaySchema` and the
   module that declared it, `packages/spec/src/kernel/metadata-customization.zod.ts`, were **retired
   and deleted whole** under ADR-0049 enforce-or-remove: maintainer ruling of 2026-08-29 on
   [#12057](https://github.com/objectstack-ai/objectstack/issues/12057#issuecomment-5459699497)
   (verbatim 「同意」), executed by PR
   [#13186](https://github.com/objectstack-ai/objectstack/pull/13186) (merged 2026-08-29). The future
   phase the model was held for is itself ruled out by
   [ADR-0126](./0126-packaged-metadata-customization-model.md) §6: wall 3 separates upgrades from
   choices — a package upgrade rewrites the packaged **base**, and the customer's choices live in the
   activation ledger, which no upgrade merges into or un-makes — and wall 4 supersedes the paper
   protocol outright ("nothing may build against it"). ⛔ **This principle's own decision is
   unaffected** — customizations are still full-JSON deltas, field-level patches are still not
   implemented, and the stored unit is still the entire item document. What changed is only the
   reserve this sentence pointed at: the RFC 7396 / 3-way-merge direction is **closed, not
   deferred**, and ADR-0126 §6 is the model that replaced it.
4. **Forms render from Zod, not from physical tables.** Studio's view/dashboard editors generate their forms from `@objectstack/spec` Zod schemas through `z.toJSONSchema()`. Forms never reflect a `*.object.ts` shape.
5. **Whitelist by type.** Only types explicitly enabled for overlay can be saved through `PUT /api/v1/meta/*`. Phase 1 ships with `view` and `dashboard` enabled; other types return `400 customization_not_allowed`.

### Storage shape

`sys_metadata` schema (`packages/metadata-core/src/objects/sys-metadata.object.ts`) is the storage substrate. No schema changes needed in Phase 1:

| column | role |
|---|---|
| `id` | UUID |
| `type` | metadata type (e.g. `view`, `dashboard`) |
| `name` | item name (snake_case) |
| `project_id` | scope key — `NULL` for platform-global, set for per-project overlays |
| `scope` | label `'project'` or `'platform'` (cosmetic; project_id is authoritative) |
| `metadata` | **full JSON document** (entire view/dashboard payload) |
| `state` | `'active'` (or `'archived'` for soft-delete) |
| `version` | monotonic counter for optimistic concurrency |
| `created_at` / `updated_at` | audit timestamps |

The existing unique index `(type, name, project_id)` already enforces "one customization per item per project". Multi-tenant (per-organization) refinement is **Phase 2** — see Open Questions.

### Read order

`getMetaItem` is rewritten to query in this order:

1. `sys_metadata` overlay row (`project_id = this.projectId ?? null`).
2. In-memory `SchemaRegistry` (control-plane kernels only — project kernels skip because the registry is process-global).
3. `MetadataService` (artifact source on project kernels; runtime-registered items on control plane).

### Whitelist enforcement

Implemented in `saveMetaItem` and `deleteMetaItem`:

```ts
const OVERLAY_ALLOWED_TYPES = new Set(['view', 'views', 'dashboard', 'dashboards']);
if (this.projectId !== undefined && !OVERLAY_ALLOWED_TYPES.has(request.type)) {
  throw new Error('[customization_not_allowed] ...');
}
```

Single-kernel deployments (no `projectId`) keep their existing behaviour (any type writable).

### Deprecation of duplicated metadata `*.object.ts`

Five files in `packages/platform-objects/src/metadata/` duplicate a Zod schema that already exists in `@objectstack/spec` and contributed nothing but drift risk. They are marked `@deprecated` immediately and slated for removal in the next major release:

| deprecated `*.object.ts` | canonical Zod schema |
|---|---|
| `metadata/sys-view.object.ts` | `spec/src/ui/view.zod.ts` |
| `metadata/sys-flow.object.ts` | `spec/src/automation/flow.zod.ts` |
| `metadata/sys-agent.object.ts` | `spec/src/ai/agent.zod.ts` |
| `metadata/sys-tool.object.ts` | `spec/src/ai/tool.zod.ts` |
| `metadata/sys-object.object.ts` | `spec/src/data/object.zod.ts` |

`sys-metadata.object.ts` and `sys-metadata-history.object.ts` are retained — they are the storage substrate, not duplicates of any metadata type.

`MetadataProjector` (`packages/metadata/src/projection/metadata-projector.ts` — *Path note, 2026-09:
the module was deleted in `516f48ca9`, the same change that implemented this ADR; the name survives
only in `packages/metadata/src/migrations/drop-projection-tables.ts`*) becomes dead code under this ADR. It is left in place for one release as a no-op safety net, and removed in the next major along with the deprecated objects.

## Consequences

### Positive

- `PUT /api/v1/meta/view/<name>` and `PUT /api/v1/meta/dashboard/<name>` now **persist** in project-kernel mode. The silent loss is gone.
- Customizations survive restart, because `loadMetaFromDb` no longer short-circuits on project kernels.
- `DELETE /api/v1/meta/{view,dashboard}/<name>` provides a "reset to factory default" semantic without restarting the kernel.
- The duplicated `*.object.ts` files no longer mislead developers into thinking the metadata flows through a physical projection table.
- Zod-first prime directive enforced at the binding layer, not just code review.

### Negative / accepted trade-offs

- **Full-document replacement, not patch.** A customer who changed one column width still ships a full view JSON. Diff/merge tooling is a follow-up phase, gated on the customer scenarios that actually need it.
- **Per-organization isolation deferred to Phase 2.** Phase 1 scopes overlays by `project_id` only. In single-tenant per-project deployments this is identical to "single overlay per environment". A `(project_id, organization_id)` composite scope is planned once the auth context plumbs `organization_id` end-to-end.
- **Package upgrade conflicts not detected.** If a customer overlay references a field the package later removes, the overlay will hide the new value but `getMetaItem` returns the customer JSON unchanged. A `validateCustomizationAgainstArtifact()` boot pass is planned for the phase that introduces in-place package upgrades.
- **Studio data-plane writes (`POST /api/v1/data/sys_view`) still work** during the deprecation window. After Studio is cut over to `PUT /api/v1/meta/view/<name>`, a one-time migration script translates surviving rows into `sys_metadata` overlay rows.

### Open questions

1. **Organization-level overlay** vs project-level: Phase 2 work. Requires (a) auth context propagation, (b) composite unique index, (c) read-order extension `org → project → artifact`.
2. **Artifact source** (`local-file` vs `artifact-api` vs OCI layer): out of scope for this ADR — see `MetadataPluginConfigSchema.bootstrap` in `metadata-plugin.zod.ts`. Cache invalidation when a new artifact ships in production will be a separate ADR.
3. **Studio Zod-to-form pipeline**: Phase 6. Studio currently has bespoke form components per metadata type. Migrating to a shared Zod-driven renderer is independent of this ADR but completes the principle.
4. **Security objects (`sys-role`, `sys-permission-set`)**: candidates for a separate ADR (Phase 5b). They mix "role definition" (metadata-like) and "role assignment" (runtime data) in the same table — the split mirrors the customization/data divide formalised here.

## Verification

- Unit:`saveMetaItem` upserts on `(type, name, project_id)`; `deleteMetaItem` removes the row; whitelist enforced.
- Integration: PUT writes a row; GET returns the overlaid value; restart preserves; DELETE returns to artifact default.
- Browser E2E: Studio dashboard edit + save + reload demonstrates persistence in the [HotCRM reference app](https://github.com/objectstack-ai/hotcrm).
- SQL: `sys_metadata` rows visible with `type='dashboard'`, `scope='project'`, `metadata` containing the full JSON document.

---

## References

- `packages/metadata-protocol/src/protocol.ts` — `getMetaItem`, `saveMetaItem`, `deleteMetaItem`, `loadMetaFromDb` (this ADR's primary site)
- `packages/rest/src/rest-server.ts` — `PUT/GET/DELETE /api/v1/meta/:type/:name` routes
- `packages/spec/src/api/protocol.zod.ts` — `ObjectStackProtocol` interface (`deleteMetaItem` added)
- `packages/spec/src/kernel/metadata-plugin.zod.ts` — `MetadataTypeRegistryEntrySchema.supportsOverlay` (future hook for the whitelist)
- `packages/spec/src/kernel/metadata-customization.zod.ts` — pre-existing `MetadataOverlaySchema` (kept; field-level patches are a future phase, not implemented here) — ⚠️ **retired; this file no longer exists** (#13185, 2026-08-29). Deleted whole by PR [#13186](https://github.com/objectstack-ai/objectstack/pull/13186) under ADR-0049 enforce-or-remove; the correction is recorded once, under *Design principles (binding)* item 3 above.
- `packages/platform-objects/src/metadata/sys-{view,flow,agent,tool,object}.object.ts` — files marked `@deprecated` by this ADR
- [HotCRM reference app](https://github.com/objectstack-ai/hotcrm) — primary E2E reference workspace

---

## Addendum — 2026-05-16: Phase 4 list-merge gate fix + overlay id-stripping rule

Two implementation issues were discovered during browser E2E verification with the [HotCRM reference app](https://github.com/objectstack-ai/hotcrm) and fixed:

### 1. List endpoint did not include overlay rows in project kernels

`getMetaItems(type)` in `packages/metadata-protocol/src/protocol.ts` was gated by
`if (this.projectId === undefined)` before consulting `sys_metadata`. Project
kernels — which are precisely where overlays live — therefore returned only
artifact entries. `GET /api/v1/meta/view` listed 16 artifact items and zero
overlays even when overlay rows existed.

**Fix:** removed the gate. List responses now merge artifact entries with
overlay rows from `sys_metadata` for the active organization.

### 2. Overlay payload must not inherit the source artifact's `id`

When the Console "Duplicate view" action stored a new overlay, it spread the
source view spec verbatim into the overlay payload. Artifact views include an
internal `id` field, so the duplicate overlay (stored under a new `name` like
`all_leads_copy_xxx`) carried `id='all_leads'` from the source. The Console
tab-bar dedup logic keys on `id`, so the duplicate silently shadowed the
original tab.

**Rule (now binding):** **overlay specs are name-keyed only**. Clients must
strip the `id` field from any source spec before persisting an overlay. The
Console additionally normalises loaded overlays via `id: spec.name || spec.id`
as defence-in-depth.

### Verified operations (browser E2E)

After the fixes, all view-CRUD operations were verified end-to-end in the
[HotCRM reference app](https://github.com/objectstack-ai/hotcrm) against `sys_metadata`:

| Operation | Storage check |
|---|---|
| Duplicate | new row appears with clean `name`-keyed identity |
| Pin | `isPinned=1` persisted |
| Rename | `label` persisted |
| Set as default | `isDefault=1` persisted (other rows cleared) |
| Delete | row removed, tab disappears, URL navigates away |
| Reload | overlay tab survives page refresh |
| GET `/api/v1/meta/view/:name` | returns full merged spec |

---

## Addendum — 2026-05-16 (b): deprecated metadata objects deleted

The five deprecated metadata-projection objects (`sys_object`, `sys_view`,
`sys_flow`, `sys_agent`, `sys_tool`) were **removed entirely** in this cycle:

- Deleted: `packages/platform-objects/src/metadata/sys-{object,view,flow,agent,tool}.object.ts`
- Deleted: `packages/metadata/src/projection/` (`MetadataProjector` class and re-exports)
- Removed from `packages/metadata/src/plugin.ts` `queryableMetadataObjects` array — only `sys_metadata` + `sys_metadata_history` remain (the ADR-0005 storage substrate)
- Removed from Setup app navigation (`packages/platform-objects/src/apps/setup.app.ts` "Platform" group): `Objects / Views / Flows / Agents / AI Tools` entries are gone. The remaining Platform entries are `Apps / Packages / Installations / All Metadata`
- `DatabaseLoader.enableProjection` option and `projector` field deleted; save/delete paths no longer fan out to projection tables
- `service-ai/ai-conversation.object.ts` `agent_id` field switched from `Field.lookup('sys_agent', …)` to `Field.text` since the lookup target no longer exists — AI agents are metadata-only and identified by `name` inside `sys_metadata`
- New idempotent cleanup migration: `dropProjectionTables(driver)` exported from `@objectstack/metadata/migrations`, drops the five stale tables from databases provisioned before this cycle

After the change, `/api/v1/data/sys_view` (and the four siblings) returns **404
object_not_found**. All metadata customisation flows through the overlay
endpoints (`PUT/GET/DELETE /api/v1/meta/{type}/:name`) backed by
`sys_metadata` JSON rows only.

---

## Addendum — 2026-05-16 (c): spec validation on overlay save

`PUT /api/v1/meta/:type/:name` now validates the payload against the
canonical Zod schema before persisting to `sys_metadata`. Prior to this
change, any JSON shape was accepted and stored verbatim, surfacing as
runtime errors only at read time when the merged effective metadata was
fed into the UI engine.

Implementation (`packages/metadata-protocol/src/protocol.ts`):

- `resolveOverlaySchema(type, item)` dispatches by metadata type:
  - `view` → `ListViewSchema` or `FormViewSchema` (picked by the `type`
    discriminant: form types `simple / tabbed / wizard / split / drawer / modal`
    → `FormViewSchema`; everything else → `ListViewSchema`).
    A naive `z.union` was rejected because its branch errors collapse to an
    opaque "Invalid input" message — explicit dispatch produces real field
    paths.
  - `dashboard` → `DashboardSchema`.
  - Other types → `null` (validation skipped, preserves legacy control-plane
    writes for `app`/`package`/etc. that pre-date strict schemas).
- `saveMetaItem` runs `safeParse`. On failure, throws an error with
  `code='invalid_metadata'`, `status=422`, and a structured `issues` array
  carrying `path/message/code` for each Zod issue. REST layer
  (`packages/rest/src/rest-server.ts`) already propagates `status`
  and `code` to the response.
- The persisted document of a `view` is the parsed value of every key its
  request body carried (`projectStorableViewBody`), not the whole parse
  output: a key nothing declares is dropped, a declared key keeps its parsed,
  normalised value, a moved key is stored under its canonical spelling
  (`groups` → `sections`, `visibleOn` → `visibleWhen`), and a schema default
  the author did not write is not stored — the rule
  [ADR-0087's addendum 2026-08-01b](./0087-metadata-protocol-upgrade-contract.md#addendum-2026-08-01b--flows-reach-the-finish-line-too-4454)
  records for a flow's `storable`. The stored row re-parses to exactly what
  the save accepted. A key a client writes onto a stored `view` row and reads
  back after a reload is declared on the type's schema, with its meaning, so
  the parse keeps it. The canonical fields are type-checked, and the stored
  row is what the contract says it is. Every other type still stores its
  request body (`request.item`). In force since PR #20868 (`9905e61ca2`);
  rows stored before it are not migrated. The notes below record what is
  declared and what a `view` save stores.

  > **Amended (2026-09-30) — the persisted document is the parsed body once
  > every round-trip key is declared, and a stored `view` row's round-trip
  > keys now are.** Provenance: ruling 甲 on #20051 — maintainer
  > 「开始总监决裁」, 2026-09-27, director batch #227 item 2, recorded on the
  > card as comment 5856781584 — which keeps the persistence half of ruling A
  > (comment 5824043998, item 2) as the end state: 「a saved view is the
  > parsed body, every key the console reads back is declared on the
  > contract, and ADR-0005 appendix (c) is amended to say so」. Code cites
  > this addendum as "ADR-0005 appendix (c)". Why: stored as sent, the Studio
  > keys lived in the store and nowhere in the contract, and nothing failed
  > while the parse dropped them unread. State the console needs after a
  > reload is declared, not kept alive by a store-the-raw-request exception.
  >
  > 1. **Superseded.** The bullet above read, as written on 2026-05-16:
  >    "The persisted document is the **original** `request.item`, NOT
  >    `parsed.data`. Studio attaches auxiliary fields (`isPinned`,
  >    `isDefault`, `sortOrder`, `objectName`, …) that aren't in the
  >    canonical schema; storing `parsed.data` would silently strip them on
  >    every save. This trades strict-stripping against forward compatibility
  >    for Studio extensions — the canonical fields are still type-checked."
  > 2. **What "every round-trip key is declared" means for `view`** (stage
  >    (ii) of the ruling, #20456, PR #20474). It means one record:
  >    `packages/spec/src/ui/view.zod.ts#VIEW_CONSOLE_ROUND_TRIP_KEYS`, each key the console writes onto a stored `view` row and reads back, mapped to the `#VIEW_METADATA_MEMBERS` branches it is declared on.
  >    `packages/spec/src/ui/view-console-round-trip-keys.test.ts` holds the
  >    record equal to the census of objectui's console at the
  >    `.objectui-sha` pin, and holds each (key, member) pair declared,
  >    described and kept by a parse. A new round-trip key joins the record,
  >    declared on its members, in the change that adds the console write.
  > 3. **The declarations, key by key** — a reading at `origin/main`
  >    `c9c182ed`; the record, not this list, is the authority. Two members
  >    carry them: `viewItem`, published as `packages/spec/src/ui/view.zod.ts#ViewItemWireSchema`, and `listOverlay`, published as `packages/spec/src/ui/view.zod.ts#VIEW_METADATA_MEMBERS.listOverlay`.
  >    - `isPinned`, `sortOrder`, `visibility`: one declaration, `packages/spec/src/ui/view.zod.ts#viewSwitcherRowStateFields`, spread into the two members by `#viewItemWireFields` and `#listOverlayRoundTripFields`.
  >    - `isDefault`: `packages/spec/src/ui/view.zod.ts#viewItemBaseShape` on `viewItem`, `#flattenedViewOverlayFields` on `listOverlay`.
  >    - `columnState`: `packages/spec/src/ui/view.zod.ts#viewItemWireFields` on `viewItem`, `#flattenedViewOverlayFields` on `listOverlay`.
  >    - `_isOverride`: `packages/spec/src/ui/view.zod.ts#listOverlayRoundTripFields`, on `listOverlay` only, the one row shape the console's settings-overlay marker is written on.
  >
  >    No form-overlay row carries these keys: the switcher lists list-family
  >    views only.
  > 4. **The census's other finds map to a spelling already declared, not to
  >    a new key.** `objectName`, named in the superseded bullet, maps to
  >    `object`; a top-level `id` maps to `name`; a bare-array
  >    `exportOptions` maps to the object form the parse lifts it to.
  >    `filter[].id` / `sort[].id` are removed before the parse by `packages/spec/src/ui/view.zod.ts#stripViewConsoleDecorations` (`#VIEW_CONSOLE_ROW_DECORATIONS`).
  >    `_draft` / `_diagnostics` are `packages/spec/src/kernel/metadata-read-decorations.ts#METADATA_READ_DECORATIONS`, stamped on the read and never stored.
  >    The record's docblock gives the reason for each.
  >
  > ⚠️ **Historical — superseded.** Items 5 and 6 record the interim state and
  > the plan as they stood at stage (iii), and are retained verbatim. The
  > storage switch landed in PR #20868 (`9905e61ca2`) under ruling B, without
  > the production count item 6 names, which the maintainer waived. The next
  > note carries the present tense.
  >
  > 5. **Interim state: the storage switch is stage (iv) of #20051, and it
  >    has not landed.** Until it does, `packages/metadata-protocol/src/protocol.ts#saveMetaItem` stores the request body, with the normalizations it grafts back from the parse, and the pins that hold that verbatim save stay green.
  >    One of them is `packages/objectql/src/protocol-meta.test.ts`
  >    "preserves Studio-only auxiliary fields verbatim (not stripped)", the
  >    2026-05-16 "unknown extras preserved" case listed below. So today a
  >    key no member declares is still stored: "declared" does not yet mean
  >    "the only keys stored".
  > 6. **What stage (iv) does, on #20051 itself.** Persistence stores the
  >    parsed body; the GUARD pins flip to assert the declared round-trip
  >    instead of the verbatim save; the top-level `options` of
  >    `ViewItemWireSchema` is judged in the same step; and the switch lands
  >    only once the count of stored `view` rows carrying undeclared top-level
  >    keys has been measured against production `sys_metadata`. Made before
  >    its prerequisites, the switch turns 「stored and unread」 into 「200,
  >    then the user's pinned / sort / visibility state silently dropped」.

  > **Amended (2026-09-30) — the storage switch is in force for `view`: a
  > saved view stores the parsed value of every key its request body carried,
  > not the whole parse output.** Provenance: ruling B on #20051 — maintainer
  > 「同意  批次 #256」, 2026-09-30, director batch #256 item 3, Q2 = B,
  > recorded on the card as comment 5910106571 — which rules that "a saved
  > view stores the keys the author wrote, normalised by the parse: undeclared
  > keys dropped, schema defaults NOT materialised". The maintainer's
  > 「20051 不考虑现有的数据」 (comment 5909085121) waived the stored-row count
  > the first note's item 6 made a precondition. Stage (iv) of ruling 甲
  > landed under ruling B in PR #20868, merged as `9905e61ca2`. Why B rather
  > than the whole parse output: views and flows keep one rule, a stored row
  > carries no schema default the author did not write, so it never pins the
  > day's default or records a choice the author never made.
  >
  > 1. **Superseded.** Written at stage (iii), the bullet above read: "The
  >    persisted document is the **parsed body** (`parsed.data`) once every
  >    round-trip key is declared. A key a client writes onto a stored row and
  >    reads back after a reload is declared on the type's schema, with its
  >    meaning, so the parse keeps it; a key nothing declares is not stored.
  >    The canonical fields are type-checked, and the stored row is what the
  >    contract says it is. ⚠️ **Ruled, not yet in force:** the storage switch
  >    is the ruling's last stage and has not landed, so today `saveMetaItem`
  >    still stores the request body (`request.item`). The note below records
  >    what is declared and what remains." The Status line's ruling 甲 entry
  >    ended "and the storage switch itself is the ruling's last stage, not
  >    yet landed — see the amendment note under that addendum's
  >    persisted-document bullet".
  > 2. **What a `view` save stores.** For `view` only, `packages/metadata-protocol/src/protocol.ts#saveMetaItem` stores what `packages/metadata-protocol/src/protocol.ts#projectStorableViewBody` builds from the request body and its parse:
  >    - a key the body carried and the parse kept is stored with its parsed
  >      value, so a legacy filter `operator` spelling is stored normalised
  >      and a bare-array `exportOptions` in its object form;
  >    - a key the body carried and the parse did not keep is dropped: an
  >      undeclared key (`objectName`, a top-level `id`), a console
  >      decoration (`sort[].id`), or the old spelling of a moved key;
  >    - a key the parse added is stored only when a re-parse of the body
  >      does not reproduce it: that is a moved key, stored under its
  >      canonical spelling (`groups` → `sections`, `visibleOn` →
  >      `visibleWhen`). A key the re-parse reproduces is a schema default,
  >      and it is not stored.
  >
  >    The projection re-parses the body it builds until that re-parse equals
  >    the save's parse, so the stored row re-parses to exactly what the save
  >    accepted. If no such body is found, the whole parse output is stored
  >    and a warning is logged once per view: nothing the author wrote is
  >    lost, only that row's defaults are pinned.
  > 3. **The two grafts no longer run on a `view` save.** `packages/metadata-protocol/src/protocol.ts#graftNormalizedOperators` and `packages/metadata-protocol/src/protocol.ts#graftFoldedFormSections` are special cases of the projection.
  >    Every other type still stores its request body, with the
  >    normalizations `saveMetaItem` applied to it before the switch.
  > 4. **A `view` item record's top-level `options` is refused by name** (Q3
  >    = A of the same ruling), the judgement the first note's item 6 left
  >    open: `422 INVALID_METADATA` at `options`, with the prescription to
  >    write `config.KIND` (`packages/spec/src/ui/view.zod.ts#VIEW_ITEM_OPTIONS_REFUSED`; the ADR-0087 semantic entry `view-item-options-bag-refused`).
  >    The flattened list overlay keeps its legacy `options` bag, judged key
  >    by key.
  > 5. **The pins.** `packages/metadata-protocol/src/protocol.project-storable-view-body.test.ts`
  >    holds the projection's rules and its fail-safe. The stage (iv) blocks
  >    of `packages/metadata-protocol/src/protocol.graft-folded-form-sections.test.ts`
  >    hold the save: the console's toolbar saves store no `type` default, an
  >    undeclared key is dropped, the persisted body parses to exactly what
  >    the save parsed, and a page is stored as sent. The 2026-05-16 "unknown
  >    extras preserved" case listed below is re-judged in
  >    `packages/objectql/src/protocol-meta.test.ts`: the declared round-trip
  >    keys are stored and `objectName` is dropped.

Sample 422 response:

```json
{
  "error": "[invalid_metadata] view/test_bad_view failed spec validation: columns: Invalid input",
  "code": "INVALID_METADATA"
}
```

Tests added in `packages/objectql/src/protocol-meta.test.ts`
(`describe('spec validation', …)`): valid view/dashboard accepted, invalid
shapes return 422 with `issues`, unknown extras preserved, unregistered
types fall through, plural type strings normalize correctly.

---

## Addendum — 2026-05-16 (d): registry-driven opt-in + overlay-uniqueness index

### Registry-driven opt-in (was: hard-coded whitelist)

`packages/metadata-protocol/src/protocol.ts` previously gated `PUT/DELETE
/api/v1/meta/:type/:name` against a **hard-coded** `Set` of allowed types
(`OVERLAY_ALLOWED_TYPES = new Set(['view', 'dashboard'])`). Any new metadata
type that wanted to participate in the overlay system had to find and edit
that constant — invisible coupling between the spec and the runtime.

That whitelist is now derived from the **metadata type registry** (the
single source of truth defined in
`packages/spec/src/kernel/metadata-plugin.zod.ts`):

- Added a new boolean field `allowOrgOverride: z.boolean().default(false)` to
  `MetadataTypeRegistryEntrySchema`. TSDoc spells out the distinction:
  - `supportsOverlay` is **capability** (the loader can merge overlays).
  - `allowOrgOverride` is **runtime permission** (per-tenant writes via the
    REST overlay endpoint are accepted).
- In `DEFAULT_METADATA_TYPE_REGISTRY`, only `view` and `dashboard` opt in
  (`allowOrgOverride: true`). Every other entry sets it explicitly to `false`
  to keep the table self-documenting.
- `protocol.ts` builds `OVERLAY_ALLOWED_TYPES` at module-load time by walking
  the registry and including each opted-in singular type plus its plural form
  (via `SINGULAR_TO_PLURAL`). A new helper `isOverlayAllowed(type)`
  normalizes plural inputs back to singular for safety, since REST callers
  may use either form.
- Save/delete reject unsupported types with **HTTP 403 `not_overridable`**
  (was `customization_not_allowed` / 400). The new code is more accurate
  semantically — the type is definitionally not overridable, not just
  unsupported in the current build.

To extend the overlay surface to a new type (e.g. `flow`), the only edit
required is in `metadata-plugin.zod.ts`:

```ts
{ type: 'flow', …, allowOrgOverride: true, … }
```

…plus adding the type's Zod schema to `resolveOverlaySchema()` in
`protocol.ts` so the new payloads are validated. No `Set` editing.

### Overlay-uniqueness index (`schema-index`)

> ⚠️ **Historical — superseded.** Everything in this subsection describes the
> Phase-1 (2026-05-16) mechanism, and it is retained verbatim for traceability
> rather than rewritten. The migration it names was **deleted** (#6771 / PR
> #6824), its premise about drivers ignoring `indexes` declarations is **false
> today**, and two keys its example spells (`project_id`, `partial`) have since
> left the spec for reasons of their own. Read it against **"Amendment
> (2026-08-09, #6825): overlay-index delivery after the Phase-1 migration was
> deleted"** at the end of this record, which carries the present tense.

The `sys_metadata` schema previously declared a UNIQUE index on
`(type, name, project_id)`. Pre-overlay this was correct; post-overlay it
would forbid two organizations from each having their own customization of
the same `(type, name)` within a project — the central use case ADR-0005
exists to support.

Replaced with a partial UNIQUE index that scopes uniqueness by
organization and lifecycle state:

```text
indexes: [
  {
    name: 'idx_sys_metadata_overlay_active',
    fields: ['type', 'name', 'organization_id', 'project_id', 'scope'],
    unique: true,
    partial: "state = 'active'",
  },
  …
]
```

Drivers ignore `indexes` declarations on synced tables today, so a new
idempotent migration is provided and run automatically by
`DatabaseLoader.ensureSchema()`:

- `addSysMetadataOverlayIndex(driver)` — exported from
  `@objectstack/metadata/migrations`.
- Issues `CREATE UNIQUE INDEX IF NOT EXISTS … WHERE state = 'active'`.
- Falls back to a non-unique composite index on engines that don't support
  partial indexes (MySQL); application code in `saveMetaItem` provides
  upsert semantics so duplicates are still prevented.
- Failures are non-fatal — the migration logs and returns; the app boots.

### Design principle (codified)

> **One Zod source per metadata type.**
>
> For each metadata type (view, dashboard, flow, agent, tool, …):
>
> 1. The **shape** lives in exactly one Zod schema under
>    `@objectstack/spec/{domain}/*.zod.ts`.
> 2. The **opt-in for runtime org customization** lives in exactly one
>    place: the `allowOrgOverride` boolean on its
>    `DEFAULT_METADATA_TYPE_REGISTRY` entry.
> 3. The **overlay validator** lives in exactly one place:
>    `resolveOverlaySchema()` in `packages/metadata-protocol/src/protocol.ts`.
>
> Do **not** re-declare the same shape as a `*.object.ts` (the
> projection-table pattern is removed; see Addendum 2026-05-16 (b)).
> Do **not** maintain a parallel whitelist of "types that can be edited at
> runtime" outside the registry.
>
> Forms in Studio that edit metadata should ultimately be derived from the
> Zod schema (Phase 6 — `p6-form-render-from-zod`); until then, hand-rolled
> dialogs MUST be kept in lock-step with the canonical schema (the
> 2026-05-16 (d) view-types fix in §14 of the working plan is what happens
> when they drift).

---

## Addendum — 2026-05-16 (e): artifact source & refresh semantics

ADR-0005 says the **artifact** (`dist/objectstack.json`) is the source of
truth for built-in metadata, while `sys_metadata` carries per-org overlays.
The artifact has multiple plausible delivery channels in production. This
addendum nails down what each implies for overlay validity, cache
invalidation, and upgrade behaviour. The runtime defaults to the local
file source today; the others are forward-compatible plans.

### Artifact source variants

| Source | Typical environment | How runtime fetches | Mutation event |
|---|---|---|---|
| **Local file** (default) | Dev, single-host servers | `fs.readFile(dist/objectstack.json)` at boot | Process restart / SIGHUP |
| **HTTP fetch** | Multi-tenant cloud, control-plane–driven rollouts | Boot-time GET against control plane (`GET /api/v1/control/artifact/:project/:version`); ETag cached on disk | Webhook from control plane → SIGHUP / hot-reload |
| **OCI image layer** | Containerised deploys, GitOps pipelines | Image tag pin → image pull → file mounts at known path → boot reads file | Pod rollout (Kubernetes / Nomad) |

All three converge on the same in-memory shape: the parsed artifact is
loaded into `SchemaRegistry`. The differences are purely about **when** a
new shape becomes visible and **how** the runtime is told to re-load.

### Refresh model (current vs. future)

- **Today (Phase 1–6):** Boot-time only. Re-reading the artifact requires
  process restart. Overlay rows in `sys_metadata` are independent and
  outlive restarts; they are merged on every read.
- **Future (post-ADR-0005):** A `metadataRegistry.reload()` API that:
  1. Re-reads the artifact (file / HTTP / OCI).
  2. Diffs the new artifact against the in-memory baseline.
  3. Drops the metadata cache (and the `DatabaseLoader` LRU) for any
     `(type, name)` whose baseline changed.
  4. Re-validates each affected overlay row against the **new** baseline
     schema (see "Customization validation" below).

### Customization validation against artifact upgrades

When the artifact upgrades (a new package version of the underlying view /
dashboard ships), an existing org overlay may reference fields the new
schema no longer accepts (renamed columns, removed sub-configs, tightened
enums). The runtime cannot silently merge a stale overlay — it must
quarantine it and surface a remediation hook.

**Strategy:**

1. After artifact load, walk all overlay rows for affected `(type, name)`.
2. Run them through the canonical Zod schema (the same
   `resolveOverlaySchema()` used at write time).
3. On failure:
   - Set `state = 'conflict'` (existing column on `sys_metadata`).
   - Append a `sys_metadata_history` entry with `actor='system:upgrade'`,
     reason `artifact_schema_drift`, and the Zod issues array.
   - Exclude the row from the read-time merge → effective metadata falls
     back to the artifact baseline (graceful degradation, no broken UI).
4. Studio surfaces a per-org "Conflicts" inbox listing the quarantined
   rows so an admin can re-edit and re-save (which clears `conflict`).

This bounded validation step is cheap (overlays are typically tens of
rows per org per project) and runs only on artifact upgrade events, not
on every request.

### Cache invalidation contract

| Cache | Owner | Invalidation trigger |
|---|---|---|
| `SchemaRegistry` (artifact data) | Kernel | Boot, explicit `reload()` |
| `DatabaseLoader.LRUCache` (overlay rows) | `@objectstack/metadata` | Per-`(type, name, org)` on save / delete; full clear on `reload()` |
| In-memory merged effective metadata | `protocol.ts` `getMetaItem` (no cache today) | N/A — re-merged on every call (Phase 3 deferred caching) |

The merged-effective layer is intentionally uncached today. When that
becomes a hotspot, the cache key must be `(type, name, organization_id,
artifactVersionHash)` so that an artifact bump naturally invalidates all
entries derived from the prior baseline.

### Open questions (out of scope for this ADR)

- **Atomic artifact swap on running instances** — file source can be
  `mv` and re-read; HTTP/OCI sources need rendezvous semantics (drain
  in-flight requests before swap?). Defer to a deployment-runtime ADR.
- **Per-tenant artifact pinning** — if tenants must upgrade independently,
  the registry needs a tenant-aware artifact resolver. Today's model
  assumes one artifact per ObjectOS instance.
- **Cross-version overlay migration scripts** — when a field is renamed in
  a new artifact, an overlay that referenced the old name should ideally
  be auto-rewritten rather than quarantined. Requires a migration
  contract on the package author side; tracked separately.

---

## Addendum: Two-tier authorization (PR-10d.7, 2026-05)

The original ADR gates writes purely on `allowOrgOverride` (type-level).
This proved too coarse for one category of types: those that ship
executable code (`hook`, `validation`) declare
`allowOrgOverride: false` AND `allowRuntimeCreate: true`. The intent —
documented in `metadata-plugin.zod.ts` — is "users may author brand-new
items of this type, but artifact-shipped items remain immutable".
The original gate forbade both, blocking the documented user flow.

### Two-tier rule

For any `(type, name)` write:

| Item exists at name as… | Required flag |
|---|---|
| Artifact (`registry._packageId` set to a real packageId) | `allowOrgOverride: true` |
| DB-only (no artifact at this name) | `allowOrgOverride OR allowRuntimeCreate` |

The artifact origin is determined server-side from the
`SchemaRegistry._packageId` tag, which is set only by artifact loaders
passing a truthy packageId argument. Request payloads cannot influence
the classification.

### New error code

- `not_overridable` — artifact-backed item, type has `allowOrgOverride: false`.
- `not_creatable` — brand-new item, type has both flags false.
  Distinct so the UI can offer different guidance (the former says
  "edit source", the latter says "this type forbids runtime creation").

### Intent threading

`PutOptions.intent` / `DeleteOptions.intent` carry a
`MetadataWriteIntent = 'override-artifact' | 'runtime-only'` from the
protocol layer down to the repository's `assertAllowed`. The repo
provides defense-in-depth: even when called directly with `runtime-only`,
it still requires the target type to declare `allowRuntimeCreate: true`.

### Read path

Runtime-create types declare `supportsOverlay: false`, but the read
path (`getMetaItem`, `getMetaItems`) consults `sys_metadata`
unconditionally. A DB-only `hook` row authored at runtime is therefore
visible to subsequent reads even though the type is not "overlay-eligible"
in the original ADR sense. Tested explicitly in
`protocol-meta.test.ts > two-tier authorization`.

### Provenance edge case

`loadMetaFromDb` registers DB-rehydrated objects with a synthetic
`_packageId = 'sys_metadata'` (objectql/protocol.ts ≈ line 3092). The
`isArtifactBacked` classifier treats this sentinel as "not an artifact"
so DB-only objects retain runtime-authored semantics.

### Collision warning

When an artifact loader registers an item whose name already exists in
the registry as a DB-only entry (registered without a packageId), the
runtime overlay layer silently shadows the artifact value (correct
ADR-0005 behavior). Since the silent shadowing can surprise operators
on package upgrade, `Registry.registerItem` now emits a single
`[Registry] Collision` console.warn naming both sources so the situation
is discoverable in startup logs.

### Plugin-registered types (runtime-create gate parity)

`DEFAULT_METADATA_TYPE_REGISTRY` is the *static* spec-defined registry
(object, view, hook, …). Plugins register additional metadata types at
runtime — e.g. `theme`, `api`, `connector`, `data`, `mapping`, `policy`,
`sharing_rule`, `webhook`, `analyticsCube`, `package`. These types have
no static registry entry.

**Invariant:** the listing endpoint (`protocol.getMetaTypes()`) and the
write-path gates (`protocol.isRuntimeCreateAllowed`,
`sys-metadata-repository.assertAllowed`) MUST agree on
`allowRuntimeCreate` for every type they describe. `getMetaTypes()`
synthesises descriptors for runtime-registered types with
`allowRuntimeCreate: true`; both write gates mirror this by treating
"type has no entry in the static registry" as runtime-creatable.

Without that parity, the admin UI advertises a type as writable, then
the write endpoint 403s on save — a confusing footgun. Regression
coverage:

- `protocol-meta.test.ts > two-tier authorization > accepts brand-new
  plugin-registered type (no static registry entry)`
- `sys-metadata-repository.test.ts > put accepts plugin-registered type
  with intent=runtime-only (theme|api)`
- `sys-metadata-repository.test.ts > put refuses
  statically-registered type with allowRuntimeCreate:false (function)`
  — guards against the new "unknown ⇒ permissive" branch over-relaxing
  statically-declared opt-outs.

### Admin UX: field-level Code-vs-Effective diff

The Layers tab in the metadata editor (`objectui:packages/app-shell/src/views/metadata-admin/LayeredDiff.tsx`
in `objectui`) now defaults to a **Diff** view that compares
`layered.code` (artifact baseline) against `layered.effective` (merged)
field-by-field. Each top-level key renders as a row with a colour-coded
status (modified / added / removed / unchanged) so admins can see at a
glance what their overlay actually changes — instead of eyeballing
three blobs of JSON. Code / Overlay / Effective JSON tabs remain
available for full payload inspection.

---

## Amendment (2026-08-09, #6825): overlay-index delivery after the Phase-1 migration was deleted

**Decides nothing new.** This amendment records changes that already landed in
code, and corrects the record so a reader is not sent to a mechanism that no
longer exists. The overlay-uniqueness *decision* — at most one active
customization of a given `(type, name)` per organization — is unchanged. What
changed is **who delivers it**.

The block amended is "Overlay-uniqueness index (`schema-index`)" in *Addendum —
2026-05-16 (d)*. That block is left standing as written (Prime Directive #13: an
accepted record is not silently edited to make the past look like it always said
the present), so this section is where the present tense lives.

### The three claims, and what is true today

| Addendum (d) says | Today | Superseded by |
|:---|:---|:---|
| "`addSysMetadataOverlayIndex(driver)` — exported from `@objectstack/metadata/migrations`" | **Deleted.** The export and its module are gone; `packages/metadata/src/migrations/index.ts` carries a tombstone in their place that records the measurement and forbids re-introducing a producer for `idx_sys_metadata_overlay_active` in that package. | #6771 (PR #6824, merged 2026-08-08); `.changeset/overlay-index-single-producer.md` (since consumed by the release, `24c1b91e4`) |
| "a new idempotent migration is provided and run automatically by `DatabaseLoader.ensureSchema()`" | **No overlay-index DDL is issued from that method at all**, on either of its two paths — both call sites went with the export. What `ensureSchema()` still runs is the `project_id` → `environment_id` forward migration, which is a different concern. | #6771 (PR #6824) |
| "Drivers ignore `indexes` declarations on synced tables today" | **False** — and this one is *not* a consequence of #6771. `SqlDriver.syncDeclaredIndexes` materializes every declared index, through knex's `table.unique(fields, { indexName })` / `table.index(fields, name)`, skipping by name for idempotence. | The driver itself. The spec records the same fact where the `IDataDriver` capability bit `indexes` was retired for having no reader: "Declared indexes are materialised by the driver itself during schema sync (`SqlDriver.syncDeclaredIndexes`)". |

The third sentence is the most misleading of the three, because it is the exact
inverse of the finding that made #6771's deletion safe: measured against real
SQLite, a plain `DatabaseLoader` boot already stores
`CREATE UNIQUE INDEX idx_sys_metadata_overlay_active ON sys_metadata (type, name, organization_id, package_id)`
— the **declared** index, with the current key, present without any help from a
migration. The deleted producer could therefore only ever no-op (while reporting
`status: 'created'`) or, in its one non-no-op window, install the retired key
that nothing afterwards repaired.

> **2026-10-12 note** — "the current key" above is the four-part key #6771 measured.
> Since `5677add93f` (#22877 ruling A) the declared index and the runtime key carry a
> fifth part, `bundle_member` — see the status line and the two owners below.

### Two staleness items in the same block that PREDATE #6771

The YAML example there is stale for reasons of its own; attributing them to
#6771 would be wrong.

- **`project_id`** — renamed to `environment_id` platform-wide in v5.0 (see the
  note at the top of this record, and ADR-0006), then retired as a scope key:
  `saveMetaItem` no longer writes it, overlay reads never consult it, and it is
  not in the discriminator. The field survives on `sys-metadata.object.ts` marked
  `@deprecated`, NULL on every new row, awaiting a drop migration.
- **`partial: "state = 'active'"`** — `indexes[].partial` (with `indexes[].type`)
  was removed from the object spec at protocol 17 under ADR-0049
  enforce-or-remove (#5248 / #4943): no driver ever emitted the `WHERE` clause,
  so a declared partial index was materialized as an unrestricted one, which is
  the ADR-0078 inert-metadata shape. Stored and authored spellings are stripped
  by the ADR-0087 conversion `object-index-type-partial-removed`.
- **`scope`** is likewise not part of the current discriminator; **`package_id`**
  joined it under ADR-0048, so two installed packages shipping the same
  `(type, name)` each keep their own customization row.

### What delivers overlay uniqueness today — exactly two owners

1. **`metadata-protocol`'s `ensureMetadataOverlayIndexes`**
   (`packages/metadata-protocol/src/migrations/overlay-index.ts`, run at most once
   per protocol instance through its own `ensureOverlayIndex`) — the tier this ADR
   actually wants. Raw SQL, partial and NULL-safe:
   `(type, name, organization_id, COALESCE(package_id, ''), COALESCE(bundle_member, ''))` `WHERE state = 'active'`,
   with a sibling `idx_sys_metadata_overlay_draft` so an active row and a draft row
   for one key can coexist. The fifth part (since `5677add93f`, #22877 ruling A) is a
   bundled type's member — an `email_template`'s locale — so two members of one item
   are two rows; it is NULL for the canonical member and for every row of a name-only
   type. `COALESCE` is what constrains package-less (global) overlays and canonical
   members, which a plain UNIQUE leaves unconstrained because SQL treats NULLs as
   distinct; folded to `''`, those rows are constrained exactly as under the four-part
   key. On a dialect that cannot build the partial form it degrades to a
   **non-unique** composite index — deliberately, since an unrestricted UNIQUE
   would reject the active/draft coexistence — and reports that uniqueness is not
   enforced instead of claiming success. It builds under a throwaway name first and
   only then replaces the real one, so a failure keeps the previous index; every
   failure is reported in the ADR-0120 D4 shape and none blocks the boot.
2. **The declaration in `metadata-core`'s `sys-metadata.object.ts`** —
   `{ name: 'idx_sys_metadata_overlay_active', fields: ['type', 'name', 'organization_id', 'package_id', 'bundle_member'], unique: 'global' }`
   (`'global'` is protocol 18's spelling of the bare `true` it retired, ADR-0120 D2),
   materialized by `SqlDriver.syncDeclaredIndexes`. This is the coarse fallback a
   stack assembled without the runtime migration gets: unrestricted, so it also
   collides with archived and reset rows, and NULL-distinct on `package_id` and on
   `bundle_member` — NULL for every canonical member, so it holds no canonical row
   unique. It cannot express either refinement —
   knex's `table.unique()` has no `WHERE` and no `COALESCE` — which is why the
   runtime tier exists rather than a richer declaration.

Both owners deliberately use the **same index name**, and that is load-bearing
rather than an accident to be tidied away: `syncDeclaredIndexes` skips by name, so
the runtime migration claiming the name is exactly what stops the coarser declared
form from being re-imposed over it.

### Anchors

Both files above are registered in `scripts/adr-anchors/` against ADR-0005, so
the next author to edit either one is told which decision they are standing on.
That is the recurrence guard Prime Directive #13 names and the one thing this
amendment adds beyond prose: the producer that was deleted had no anchor, and
neither surviving owner had one either — which is how a document could go on
describing a mechanism nobody was maintaining.
